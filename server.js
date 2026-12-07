import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import session from "express-session";
import { createClient } from "@clickhouse/client";
import { Client as LdapClient, InvalidCredentialsError } from "ldapts";
import { createApplicationLogger } from "./logger.js";

dotenv.config();

const logger = createApplicationLogger();
function logError(message, error, metadata = {}, sensitiveValues = []) {
  const redact = value => sensitiveValues.reduce(
    (text, sensitiveValue) => sensitiveValue ? text.replaceAll(sensitiveValue, "[REDACTED]") : text,
    String(value ?? "")
  );
  logger.error(message, {
    ...metadata,
    error: {
      name: error?.name || "Error",
      message: redact(error?.message || error),
      stack: error?.stack ? redact(error.stack) : undefined,
    },
  });
}

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(session({
  secret: process.env.SESSION_SECRET || "replace-this-with-a-long-random-secret",
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: { httpOnly: true, sameSite: "lax", secure: false, maxAge: (Number(process.env.IDLE_TIMEOUT_MIN || 10)) * 60 * 1000 }
}));
app.use((req, res, next) => {
  const startedAt = Date.now();
  res.on("finish", () => logger.info("http_request", {
    method: req.method,
    path: req.path,
    statusCode: res.statusCode,
    durationMs: Date.now() - startedAt,
  }));
  next();
});

const PORT = Number(process.env.PORT || 5000);
const DB = process.env.CLICKHOUSE_DATABASE || process.env.CLICKHOUSE_DB || "IOB";
const HOST = process.env.CLICKHOUSE_HOST ||
  `http://${(process.env.CLICKHOUSE_HOSTS || "10.10.20.48").split(",")[0].trim()}:${process.env.CLICKHOUSE_PORT || 8124}`;
const USER = process.env.CLICKHOUSE_USER || "admin";
const PASSWORD = process.env.CLICKHOUSE_PASSWORD || "";
const REFRESH_SECONDS = Math.max(5, Number(process.env.AUTO_REFRESH_SEC || 10));
const MAX_LOGIN_ATTEMPTS = Number(process.env.MAX_LOGIN_ATTEMPTS || 3);
const DATE_VALIDATION_ERRORS = new Set([
  "Invalid date",
  "Select valid dates.",
  "Data older than 10 years is not allowed.",
  "Dates cannot be in the future.",
  "To Date cannot be earlier than From Date."
]);

const TABLES = {
  regionDaily: process.env.AGG_REGION_DAILY || "IOB.region_daily_accounts",
  branchDaily: process.env.AGG_BRANCH_DAILY || "IOB.branch_daily_accounts",
  schemeTrend: process.env.AGG_SCHM_TREND || "IOB.schmcode_trend",
  demographics: process.env.AGG_DEMOGRAPHICS || "IOB.customer_demographics20",
  regionBranchSummary: process.env.AGG_REGION_BRANCH_SUMMARY || "IOB.customer_region_branch_summary",
  kpi: process.env.AGG_KPI_90 || "IOB.kpi_agg90",
  kpiJoins: process.env.AGG_KPI_90_JOINS || "IOB.kpi_agg90_joins",
  deviceUsage: process.env.AGG_DEVICE_REGION_DAILY_USAGE || "IOB.device_region_daily_usage99",
  deviceAllocation: process.env.AGG_DEVICE_MASTER_REGION_COUNT || "IOB.device_master_region_count01",
  employeeAuth: process.env.EMP_AUTH || "IOB.emp_auth",
  loginLock: "IOB.login_lock",
  branchMaster: process.env.AGG_BRANCH_MASTER || "IOB.branch_master_dedup",
  regionMaster: process.env.AGG_REGION_MASTER || "IOB.region_master_dedup"
};
const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
function tableName(value) {
  const parts = String(value).split(".");
  if (parts.length !== 2 || !parts.every(p => identifier.test(p))) throw new Error(`Unsafe ClickHouse table identifier: ${value}`);
  return `\`${parts[0]}\`.\`${parts[1]}\``;
}
for (const value of Object.values(TABLES)) tableName(value);

async function resolveDemographicsTable() {
  const [configuredDb, configuredName] = String(TABLES.demographics).split(".");
  const dbName = configuredDb || DB;
  const exact = await rows(
    "SELECT name FROM system.tables WHERE database = {db:String} AND name = {name:String} LIMIT 1",
    { db: dbName, name: configuredName }
  );
  if (exact.length) return tableName(`${dbName}.${exact[0].name}`);

  // Ignore views so a table and its materialized view are not treated as ambiguous.
  const candidates = await rows(
    "SELECT name FROM system.tables WHERE database = {db:String} AND positionCaseInsensitive(name, 'demograph') > 0 AND engine NOT IN ('View','MaterializedView','LiveView','WindowView') AND NOT startsWith(lower(name), 'mv_') ORDER BY name",
    { db: dbName }
  );
  if (candidates.length === 1) {
    logger.warn("Using discovered demographics table", {
      database: dbName,
      table: candidates[0].name,
      configuredTable: TABLES.demographics,
    });
    return tableName(`${dbName}.${candidates[0].name}`);
  }
  if (candidates.length > 1) {
    throw new Error(
      `More than one demographics table exists in ${dbName}: ${candidates.map(x => x.name).join(", ")}. Set AGG_DEMOGRAPHICS in .env to the required table.`
    );
  }
  return null;
}

const ch = createClient({ url: HOST, username: USER, password: PASSWORD, database: DB, request_timeout: 30000 });
const activeUsers = new Map();

async function rows(query, query_params = {}) {
  const result = await ch.query({ query, query_params, format: "JSONEachRow" });
  return await result.json();
}
async function command(query) { return ch.command({ query }); }
function sendDataError(res, error, context) {
  if (DATE_VALIDATION_ERRORS.has(error?.message)) {
    return res.status(400).json({ code: "INVALID_DATE_RANGE", error: "Please select a valid date range." });
  }
  logError(context, error);
  return res.status(500).json({
    code: "DATA_UNAVAILABLE",
    error: "This information is temporarily unavailable. Please try again later."
  });
}
const esc = v => String(v ?? "").replaceAll("\\", "\\\\").replaceAll("'", "\\'");
const clean = v => String(v ?? "").replace(/[^a-zA-Z0-9_.\- ]/g, "").trim();
const isoDate = v => {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error("Invalid date");
  return d.toISOString().slice(0, 10);
};
const ymd = v => isoDate(v).replaceAll("-", "");
// Match Python date.today() used by Streamlit (server-local calendar date), not UTC ISO date.
const localDateKey = (value = new Date()) => {
  const d = value instanceof Date ? value : new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const shiftLocalDateKey = (key, offset) => {
  const [year, month, day] = key.split("-").map(Number);
  const d = new Date(year, month - 1, day, 12, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return localDateKey(d);
};
const today = () => localDateKey();

function authRequired(req, res, next) {
  if (!req.session?.user) return res.status(401).json({ code: "SESSION_EXPIRED", error: "Please sign in again." });
  const active = activeUsers.get(req.session.user.empId);
  if (active && active !== req.sessionID) {
    req.session.destroy(() => {});
    return res.status(401).json({ code: "SESSION_EXPIRED", error: "Your account was signed in from another session. Please sign in again." });
  }
  const idleLimit = Number(process.env.IDLE_TIMEOUT_MIN || 10) * 60 * 1000;
  if (req.session.lastActivity && Date.now() - req.session.lastActivity > idleLimit) {
    activeUsers.delete(req.session.user.empId);
    req.session.destroy(() => {});
    return res.status(401).json({ code: "SESSION_EXPIRED", error: "Your session expired due to inactivity. Please sign in again." });
  }
  req.session.lastActivity = Date.now();
  next();
}
function scopeFor(req, field = "REGION_NAME") {
  const u = req.session?.user;
  if (!u || u.isCentral) return "";
  const region = clean(u.region);
  if (!region) return " AND 1 = 0";
  return ` AND lower(${field}) LIKE lower('%${esc(region)}%')`;
}
function selectedRegion(region, field = "REGION_NAME") {
  if (!region || region === "All") return "";
  if (region === "__EMPTY__") return ` AND (trim(${field}) = '' OR ${field} IS NULL)`;
  return ` AND lower(trim(${field})) = lower('${esc(clean(region))}')`;
}
function selectedBranch(branch, field = "BRANCH_NAME") {
  if (!branch || branch === "All") return "";
  return ` AND lower(trim(${field})) = lower('${esc(clean(branch))}')`;
}
function dateGuard(from, to) {
  const f = new Date(`${from}T00:00:00`);
  const t = new Date(`${to}T00:00:00`);
  const now = new Date();
  const min = new Date(); min.setFullYear(min.getFullYear() - 10);
  if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) throw new Error("Select valid dates.");
  if (f < min || t < min) throw new Error("Data older than 10 years is not allowed.");
  if (f > now || t > now) throw new Error("Dates cannot be in the future.");
  if (t < f) throw new Error("To Date cannot be earlier than From Date.");
}

const METRIC_META = {
  ACCOUNT_OPENED:["KPI","Account Opened",1], CKYC_ACCOUNT_OPENED:["KPI","CKYC Accounts",2],
  REKYC:["KPI","Re-KYC",3], ACCOUNT_ACTIVATION:["KPI","Account Activation",4],
  PMSBY:["KPI","PMSBY",5], PMJJBY:["KPI","PMJJBY",6],
  BALANCE_INQUIRY:["DIGITAL_ENQUIRY","Balance Inquiry",1], CHEQUE_INQUIRY:["DIGITAL_ENQUIRY","Cheque Inquiry",2],
  ACCOUNT_STATEMENT:["DIGITAL_ENQUIRY","Account Statement",3], LEAD_REGISTRATION:["DIGITAL_ENQUIRY","Lead Registration",4],
  CA_INDIVIDUAL:["DIGITAL_ENQUIRY","CA - Individual",5], CA_PROPRIETOR:["DIGITAL_ENQUIRY","CA - Proprietor",6],
  CHEQUE_BOOK_REQUEST:["SERVICE_REQUEST","Cheque Book",1], GREEN_PIN:["SERVICE_REQUEST","Green PIN",2],
  STANDING_INSTRUCTION:["SERVICE_REQUEST","Standing Instruction",3], BLOCK_DEBIT_CARD:["SERVICE_REQUEST","Block Debit Card",4],
  STOP_CHEQUE:["SERVICE_REQUEST","Stop Cheque",5], ACTIVATE_SMS:["SERVICE_REQUEST","SMS Alert",6],
  INSTA_SAVINGS_REKYC:["SERVICE_REQUEST","Insta Savings Re-KYC",7], AADHAAR_SEEDING:["SERVICE_REQUEST","Aadhaar Seeding",8],
  NETBANKING_ACTIVATION:["SERVICE_REQUEST","NetBanking Activation",9], ACCOUNT_CLOSURE:["SERVICE_REQUEST","Account Closure",10],
  DEBIT_CARD_ISSUANCE:["SERVICE_REQUEST","Debit Card Issuance",11],
  DEMAT_2IN1:["PRODUCT_MIX","2-in-1 Demat",1], DEMAT_3IN1:["PRODUCT_MIX","3-in-1 Demat",2],
  TRADING_2IN1:["PRODUCT_MIX","2-in-1 Trading",3], TRADING_3IN1:["PRODUCT_MIX","3-in-1 Trading",4],
  APY:["PRODUCT_MIX","APY",5], SCSS:["PRODUCT_MIX","SCSS",6], PPF:["PRODUCT_MIX","PPF",7],
  INSTA_ACCOUNT_OPENED:["PRODUCT_MIX","Insta Account",8], INSTA_DIGITAL_DEPOSIT:["PRODUCT_MIX","Insta Digital Deposit",9],
  "15GH":["PRODUCT_MIX","15G/H Form",10], NOMINATION:["PRODUCT_MIX","Nomination",11],
  LIFE_CERTIFICATE:["PRODUCT_MIX","Life Certificate",12], DEPOSIT_OPENING:["PRODUCT_MIX","Deposit Opening",13],
  CAMPAIGN_SB:["PRODUCT_MIX","Campaign - SB",14]
};
const CATEGORIES = ["All","Digital Enquiry","Service Request","Specialized / Investment Products","Account Opened","CKYC","Re-KYC","Account Activation","PMJJBY","PMSBY","TAB Device"];
const CATEGORY_KEYS = {
  "Digital Enquiry": Object.keys(METRIC_META).filter(k=>METRIC_META[k][0]==="DIGITAL_ENQUIRY"),
  "Service Request": Object.keys(METRIC_META).filter(k=>METRIC_META[k][0]==="SERVICE_REQUEST"),
  "Specialized / Investment Products": Object.keys(METRIC_META).filter(k=>METRIC_META[k][0]==="PRODUCT_MIX"),
  "Account Opened":["ACCOUNT_OPENED"], "CKYC":["CKYC_ACCOUNT_OPENED"], "Re-KYC":["REKYC"],
  "Account Activation":["ACCOUNT_ACTIVATION"], "PMJJBY":["PMJJBY"], "PMSBY":["PMSBY"]
};
const LABEL_TO_KEY = Object.fromEntries(Object.entries(METRIC_META).map(([k,v])=>[v[1],k]));
const SERVICE_OPTIONS = ["All", ...Object.values(METRIC_META).map(v=>v[1]).sort()];
const qkpi = () => `SELECT METRIC_NAME, TXN_DT, METRIC_COUNT, REGION_NAME, BRANCH_NAME FROM ${tableName(TABLES.kpi)} UNION ALL SELECT METRIC_NAME, TXN_DT, METRIC_COUNT, REGION_NAME, BRANCH_NAME FROM ${tableName(TABLES.kpiJoins)} FINAL`;

app.get("/api/health", async (_req,res) => {
  try { const r = await rows("SELECT 1 AS connected"); res.json({connected:true, host:HOST, result:r[0]?.connected}); }
  catch(e) {
    logError("ClickHouse health check failed", e);
    res.status(503).json({connected:false,code:"DATA_UNAVAILABLE",error:"Service is temporarily unavailable."});
  }
});

// Local service accounts mirror the Streamlit fallback. Configure LOCAL_SERVICE_USERS
// as JSON in .env for deployment; the defaults preserve the supplied Streamlit behavior.
const LOCAL_SERVICE_USERS = (() => {
  try {
    if (process.env.LOCAL_SERVICE_USERS) return JSON.parse(process.env.LOCAL_SERVICE_USERS);
  } catch (error) {
    logError("LOCAL_SERVICE_USERS is not valid JSON", error);
  }
  return {
    super_user: { password: "super_user-secret", region: "CENTRAL" },
    admin: { password: "admin-secret", region: "PUNE" }
  };
})();
function localServiceAuth(empId, password) {
  const account = LOCAL_SERVICE_USERS?.[empId];
  if (!account || String(account.password ?? "") !== password) return null;
  return { region: `R.O.${String(account.region || "").replace(/^R\.O\./i, "")}`.toUpperCase() };
}

function isInvalidCredentialsError(error) {
  return error instanceof InvalidCredentialsError ||
    error?.name === "InvalidCredentialsError" ||
    error?.code === 49 ||
    error?.resultCode === 49;
}

// LDAP authentication + employee authorization + three-attempt lock.
app.post("/api/auth/login", async (req,res) => {
  const empId = clean(req.body?.empId || req.body?.employeeId || req.body?.username);
  const password = String(req.body?.password || "");
  if (!empId || !password) return res.status(400).json({error:"Enter username and password."});
  let ldap;
  try {
    const allowedRows = await rows(`SELECT count() AS cnt FROM ${tableName(TABLES.employeeAuth)} WHERE emp_id='${esc(empId)}' AND is_active=1`);
    if (Number(allowedRows[0]?.cnt || 0) < 1) {
      logger.warn("Authentication rejected", { reason: "user_not_authorized" });
      return res.status(401).json({code:"INVALID_CREDENTIALS",error:"The employee ID or password is incorrect."});
    }

    const lockRows = await rows(`SELECT failed_attempts,status FROM ${tableName(TABLES.loginLock)} WHERE emp_id='${esc(empId)}' ORDER BY updated_at DESC LIMIT 1`);
    const attempts = Number(lockRows[0]?.failed_attempts || 0);
    if (lockRows[0]?.status === "PERM_LOCKED" || attempts >= MAX_LOGIN_ATTEMPTS) {
      logger.warn("Authentication rejected", { reason: "account_locked" });
      return res.status(401).json({code:"INVALID_CREDENTIALS",error:"The employee ID or password is incorrect."});
    }

    // Match Streamlit: try the configured local service account before LDAP.
    const localAccount = localServiceAuth(empId, password);
    if (Object.prototype.hasOwnProperty.call(LOCAL_SERVICE_USERS, empId) && !localAccount) {
      throw new InvalidCredentialsError("Invalid local service credentials");
    }
    let region = "";
    if (localAccount) {
      region = localAccount.region;
    } else {
      const ldapPort = Number(process.env.LDAP_PORT || 636);
      const ldapUrl = `${ldapPort === 636 ? "ldaps" : "ldap"}://${process.env.LDAP_SERVER}:${ldapPort}`;
      ldap = new LdapClient({ url: ldapUrl, timeout: 8000, connectTimeout: 8000 });
      await ldap.bind(`${empId}@${process.env.DOMAIN_SUFFIX || ""}`, password);
      const filterId = empId.replace(/[\\*()\\\0]/g, c => "\\" + c.charCodeAt(0).toString(16).padStart(2,"0"));
      const search = await ldap.search(process.env.BASE_DN || "", {
        scope: "sub",
        filter: `(|(uid=${filterId})(sAMAccountName=${filterId})(employeeID=${filterId}))`,
        attributes: ["dn"]
      });
      const entry = search.searchEntries?.[0];
      if (!entry) throw new InvalidCredentialsError();
      const dn = String(entry.dn || entry.objectName || "").toUpperCase();
      const ous = dn.split(",").filter(x=>x.startsWith("OU=")).map(x=>x.slice(3).trim());
      region = ous[1] || ous[0] || "";
      for (const word of ["OFFICERS","OFFICER","STAFF","ADMIN","BRANCH","TEAM"]) region = region.replaceAll(word,"");
      region = region.trim().replace(" III","-III").replace(" II","-II").replace(" I","-I");
      if (region && !region.startsWith("R.O.")) region = `R.O.${region}`;
      region = region.toUpperCase();
    }

    await command(`INSERT INTO ${tableName(TABLES.loginLock)} (emp_id,failed_attempts,locked_until,status,updated_at) VALUES ('${esc(empId)}',0,NULL,'ACTIVE',now())`);
    await new Promise((resolve,reject)=>req.session.regenerate(err=>err?reject(err):resolve()));
    req.session.user = { empId, region, isCentral: region.includes("CENTRAL"), loginAt: new Date().toISOString() };
    activeUsers.set(empId, req.sessionID);
    logger.info("Authentication succeeded");
    res.json({authenticated:true,user:req.session.user});
  } catch (e) {
    if (isInvalidCredentialsError(e)) {
      try {
        await recordFailedLogin(empId);
      } catch (lockError) {
        logError("Could not update failed-login counter", lockError, {}, [empId, password]);
      }
      logger.warn("Authentication failed", { reason: "invalid_credentials" });
      return res.status(401).json({code:"INVALID_CREDENTIALS",error:"The employee ID or password is incorrect."});
    }
    logError("Sign-in request failed", e, {}, [empId, password]);
    return res.status(503).json({
      code:"LOGIN_UNAVAILABLE",
      error:"Sign-in is temporarily unavailable. Please try again later."
    });
  } finally {
    if (ldap) {
      try { await ldap.unbind(); }
      catch (error) { logError("LDAP client unbind failed", error, {}, [empId, password]); }
    }
  }
});
async function recordFailedLogin(empId) {
  const previous = await rows(`SELECT failed_attempts FROM ${tableName(TABLES.loginLock)} WHERE emp_id='${esc(empId)}' ORDER BY updated_at DESC LIMIT 1`);
  const next = Number(previous?.[0]?.failed_attempts || 0) + 1;
  const status = next >= MAX_LOGIN_ATTEMPTS ? "PERM_LOCKED" : "ACTIVE";
  await command(`INSERT INTO ${tableName(TABLES.loginLock)} (emp_id,failed_attempts,locked_until,status,updated_at) VALUES ('${esc(empId)}',${next},NULL,'${status}',now())`);
}

app.get("/api/auth/me", (req, res) => {
  if (!req.session?.user) return res.json({ authenticated: false, user: null });
  authRequired(req, res, () =>
    res.json({ authenticated: true, user: req.session.user }),
  );
});
app.post("/api/auth/logout", (req,res) => {
  const empId = req.session?.user?.empId;
  if (empId) activeUsers.delete(empId);
  req.session.destroy(()=>res.json({ok:true}));
});

app.get("/api/dashboard/main", authRequired, async (req,res) => {
  try {
    const regionMulti = req.query.regions ? String(req.query.regions).split("|").map(clean).filter(Boolean) : [];
    let regionFilter = scopeFor(req);
    if (req.session.user.isCentral && regionMulti.length) regionFilter += ` AND REGION_NAME IN (${regionMulti.map(v=>`'${esc(v)}'`).join(",")})`;
    // Core dashboard queries are required. Demographics is optional so a missing
    // aggregate table cannot prevent the account/region dashboard from loading.
    const [kpiTotal,kpiToday,regions,branches,schemes,branchGaugeDays,dbInfoRows] = await Promise.all([
      rows(`SELECT sum(AccountsDelta) AS total FROM ${tableName(TABLES.regionDaily)} WHERE 1=1 ${regionFilter}`),
      rows(`SELECT sum(AccountsDelta) AS total FROM ${tableName(TABLES.regionDaily)} WHERE TXN_DT=today() ${regionFilter}`),
      // This is deliberately the same grouped dataset used by Streamlit region_data().
      rows(`SELECT REGION_NAME,TXN_DT,sum(AccountsDelta) AS AccountsCreated FROM ${tableName(TABLES.regionDaily)} WHERE 1=1 ${regionFilter} GROUP BY REGION_NAME,TXN_DT`),
      rows(`SELECT BRANCH_NAME,REGION_NAME,TXN_DT,sum(AccountsDelta) AS AccountsCreated FROM ${tableName(TABLES.branchDaily)} WHERE 1=1 ${regionFilter} GROUP BY BRANCH_NAME,REGION_NAME,TXN_DT`),
      rows(`SELECT SCHMCODE,REGION_NAME,TXN_DT,sum(AccountsDelta) AS AccountsCreated FROM ${tableName(TABLES.schemeTrend)} WHERE 1=1 ${regionFilter} GROUP BY SCHMCODE,REGION_NAME,TXN_DT`),
      rows(`SELECT toString(toDate(TXN_DT)) AS day, sum(AccountsDelta) AS total FROM ${tableName(TABLES.branchDaily)} WHERE toDate(TXN_DT) BETWEEN today()-29 AND today() ${regionFilter} GROUP BY day`),
      rows(`SELECT hostName() AS host, timezone() AS timezone, toString(today()) AS clickhouseToday`)
    ]);
    // Exact page1.py equivalent: last_7 = [date.today()-6, ..., date.today()]
    // daily_7 = df_r[df_r.TXN_DT.isin(last_7)].groupby('TXN_DT').AccountsCreated.sum().reindex(last_7, fill_value=0)
    // avg_7 = daily_7.mean(); today_val = daily_7.iloc[-1].
    const gaugeToday = localDateKey();
    const gaugeDateKeys = Array.from({length: 7}, (_, i) => shiftLocalDateKey(gaugeToday, i - 6));
    const gaugeTotals = new Map(gaugeDateKeys.map(key => [key, 0]));
    for (const row of regions) {
      const rawDate = String(row.TXN_DT ?? "").trim();
      const dateKey = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : rawDate;
      if (gaugeTotals.has(dateKey)) {
        gaugeTotals.set(dateKey, gaugeTotals.get(dateKey) + Number(row.AccountsCreated || 0));
      }
    }
    const regionGaugeDaily = gaugeDateKeys.map(day => ({day, total: gaugeTotals.get(day)}));
    const regionGaugeAverage = regionGaugeDaily.reduce((sum, item) => sum + item.total, 0) / 7;
    const regionGauge = {
      daily: regionGaugeDaily,
      today: regionGaugeDaily[6]?.total ?? 0,
      average: regionGaugeAverage,
      delta: (regionGaugeDaily[6]?.total ?? 0) - regionGaugeAverage,
      dateBasis: "server-local date.today() equivalent",
      serverToday: gaugeToday,
      clickhouse: dbInfoRows[0] || null
    };
    let demographics = [];
    let warnings = [];
    try {
      const demographicsTable = await resolveDemographicsTable();
      if (!demographicsTable) {
        logger.warn("Configured demographics table was not found", { table: TABLES.demographics, database: DB });
        warnings.push("Some customer insights are temporarily unavailable.");
      } else {
        // Match Streamlit app.py demographics_data(): it selects the full
        // aggregate row and lets the UI group INCOMESOURCE,
        // EMPLOYMENTSTATUS and EDUQUALIFICATION by TOTAL_CUSTOMERS.
        // Selecting optional income-statistic columns explicitly caused the
        // entire query to fail on deployments where those columns are absent.
        demographics = await rows(`SELECT * FROM ${demographicsTable} WHERE 1=1 ${regionFilter}`);
      }
    } catch (demographicsError) {
      warnings.push("Some customer insights are temporarily unavailable.");
      logger.warn("Optional demographics query failed", { error: demographicsError.message });
    }
    res.json({total:Number(kpiTotal[0]?.total||0),today:Number(kpiToday[0]?.total||0),regions,branches,schemes,regionGauge,branchGaugeDays,demographics,warnings,regionOptions:[...new Set(regions.map(x=>x.REGION_NAME).filter(Boolean))].sort()});
  } catch(e) { sendDataError(res,e,"Main Dashboard"); }
});

app.get("/api/dashboard/region-summary", authRequired, async (req,res) => {
  try {
    const base = `SELECT COALESCE(trim(REGION_NAME),'') AS REGION_NAME, trim(BRANCH_NAME) AS BRANCH_NAME, sum(AccountsDelta) AS SUCCESSFUL_ACCOUNTS FROM ${tableName(TABLES.regionBranchSummary)} WHERE 1=1 ${scopeFor(req)}`;
    const all = await rows(`${base} GROUP BY REGION_NAME,BRANCH_NAME ORDER BY REGION_NAME,SUCCESSFUL_ACCOUNTS DESC`);
    const selected = req.query.region;
    let branchRows = [];
    if (selected !== undefined && selected !== "") {
      const clause = selected === "__EMPTY__" ? " AND (trim(REGION_NAME)='' OR REGION_NAME IS NULL)" : ` AND lower(trim(REGION_NAME))=lower('${esc(clean(selected))}')`;
      branchRows = await rows(`${base}${clause} GROUP BY REGION_NAME,BRANCH_NAME ORDER BY REGION_NAME,SUCCESSFUL_ACCOUNTS DESC`);
    }
    const todayScope = scopeFor(req);
    const todayRegionFilter = selected === undefined || selected === ""
      ? ""
      : selected === "__EMPTY__"
        ? " AND (trim(REGION_NAME)='' OR REGION_NAME IS NULL)"
        : ` AND lower(trim(REGION_NAME))=lower('${esc(clean(selected))}')`;
    const todayRows = await rows(`SELECT COALESCE(trim(REGION_NAME),'') AS REGION_NAME,trim(BRANCH_NAME) AS BRANCH_NAME,SUM(AccountsDelta) AS SUCCESSFUL_ACCOUNTS FROM ${tableName(TABLES.branchDaily)} WHERE TXN_DT=today() ${todayScope}${todayRegionFilter} GROUP BY REGION_NAME,BRANCH_NAME ORDER BY SUCCESSFUL_ACCOUNTS DESC`);
    res.json({all,branches:branchRows,today:todayRows});
  } catch(e) { sendDataError(res,e,"Regional Summary"); }
});

app.get("/api/dashboard/demographics", authRequired, async (req,res) => {
  try {
    const from = isoDate(req.query.from || new Date(new Date().setFullYear(new Date().getFullYear()-1)));
    const to = isoDate(req.query.to || today());
    dateGuard(from,to);
    const demographicsTable = await resolveDemographicsTable();
    if (!demographicsTable) {
      logger.warn("Configured demographics table was not found", { table: TABLES.demographics, database: DB });
      return res.status(503).json({
        code:"DATA_UNAVAILABLE",
        error:"Customer demographics are temporarily unavailable. Please try again later."
      });
    }
    const data = await rows(`SELECT * FROM ${demographicsTable} FINAL WHERE TXN_DT BETWEEN '${ymd(from)}' AND '${ymd(to)}' ${scopeFor(req)}`);
    res.json({from,to,rows:data});
  } catch(e) { sendDataError(res,e,"Customer Demographics"); }
});

app.get("/api/dashboard/digital-services/filters", authRequired, async (req,res) => {
  try {
    const [pairs, regions] = await Promise.all([
      rows(`SELECT DISTINCT trim(coalesce(r.REGION_NAME,'')) AS REGION_NAME,trim(coalesce(b.BRANCH_NAME,'')) AS BRANCH_NAME FROM ${tableName(TABLES.branchMaster)} AS b LEFT JOIN ${tableName(TABLES.regionMaster)} AS r ON b.RO_CODE=r.RO_CODE WHERE ifNull(b._deleted,0)=0 AND ifNull(r._deleted,0)=0 ${scopeFor(req,"r.REGION_NAME")} ORDER BY REGION_NAME,BRANCH_NAME`),
      rows(`SELECT DISTINCT trim(REGION_NAME) AS REGION_NAME FROM ${tableName(TABLES.kpi)} WHERE 1=1 ${scopeFor(req)} ORDER BY REGION_NAME`)
    ]);
    res.json({pairs,regions:regions.map(r=>r.REGION_NAME).filter(Boolean)});
  } catch(e) { sendDataError(res,e,"Digital Services Filters"); }
});

app.get("/api/dashboard/digital-services", authRequired, async (req,res) => {
  try {
    const from = isoDate(req.query.from || new Date(new Date().setFullYear(new Date().getFullYear()-1)));
    const to = isoDate(req.query.to || today());
    dateGuard(from,to);
    const region = clean(req.query.region || "All") || "All";
    const branch = clean(req.query.branch || "All") || "All";
    const category = CATEGORIES.includes(req.query.category) ? req.query.category : "All";
    const service = SERVICE_OPTIONS.includes(req.query.service) ? req.query.service : "All";
    const conditions = [`TXN_DT >= '${ymd(from)}'`,`TXN_DT <= '${ymd(to)}'`];
    const scope = scopeFor(req);
    if (scope) conditions.push(scope.replace(/^\s*AND\s*/,""));
    if (region !== "All") conditions.push(region === "__EMPTY__" ? "(trim(REGION_NAME)='' OR REGION_NAME IS NULL)" : `lower(trim(REGION_NAME))=lower('${esc(region)}')`);
    if (branch !== "All") conditions.push(`lower(trim(BRANCH_NAME))=lower('${esc(branch)}')`);
    if (service !== "All") {
      const key = LABEL_TO_KEY[service];
      conditions.push(key ? `METRIC_NAME='${key}'` : "1=0");
    } else if (category !== "All" && category !== "TAB Device") {
      const keys = CATEGORY_KEYS[category] || [];
      conditions.push(keys.length ? `METRIC_NAME IN (${keys.map(k=>`'${k}'`).join(",")})` : "1=0");
    }
    const where = conditions.join(" AND ");
    const union = qkpi();
    const [metricRows, trendRows, deviceRegion, deviceBranch] = await Promise.all([
      rows(`SELECT METRIC_NAME AS metric_name,SUM(METRIC_COUNT) AS metric_value FROM (${union}) AS kpi_all WHERE ${where} GROUP BY METRIC_NAME`),
      rows(`SELECT substring(TXN_DT,1,6) AS year_month,SUM(METRIC_COUNT) AS metric_value FROM (${union}) AS kpi_all WHERE ${where} GROUP BY year_month ORDER BY year_month`),
      loadDeviceUtilization(from,to,req,region,"All",false,region !== "All" || branch !== "All"),
      loadDeviceUtilization(from,to,req,region,branch,true,true)
    ]);
    const metricMap = new Map(metricRows.map(r=>[String(r.metric_name||"").trim().toUpperCase(), Number(r.metric_value||0)]));
    // Match the Python dashboard's zero-default behavior for known metric names.
    const metrics = Object.entries(METRIC_META).map(([key,meta])=>({
      widget_type:meta[0], metric_name:meta[1], metric_value:metricMap.get(key)||0, display_order:meta[2]
    }));
    const trendMap = new Map(trendRows.map(r=>[String(r.year_month), Number(r.metric_value||0)]));
    const trend = [];
    const cursor = new Date(`${from}T00:00:00`);
    cursor.setDate(1);
    const endMonth = new Date(`${to}T00:00:00`);
    endMonth.setDate(1);
    while (cursor <= endMonth) {
      const ym = `${cursor.getFullYear()}${String(cursor.getMonth()+1).padStart(2,"0")}`;
      trend.push({metric_date:`${ym.slice(0,4)}-${ym.slice(4,6)}-01`,metric_value:trendMap.get(ym)||0});
      cursor.setMonth(cursor.getMonth()+1);
    }
    const regionLeader = await loadDeviceUtilization(from,to,req,region,"All",false,region !== "All" || branch !== "All");
    let serviceLeaders = { regions: [], branches: [] };
    if (service !== "All") {
      const leaderWhere = conditions.join(" AND ");
      const [serviceRegions, serviceBranches] = await Promise.all([
        rows(`SELECT trim(REGION_NAME) AS name,SUM(METRIC_COUNT) AS metric_value FROM (${union}) AS kpi_all WHERE ${leaderWhere} AND trim(REGION_NAME) != '' GROUP BY name ORDER BY metric_value DESC,name ASC`),
        rows(`SELECT trim(BRANCH_NAME) AS name,SUM(METRIC_COUNT) AS metric_value FROM (${union}) AS kpi_all WHERE ${leaderWhere} AND trim(BRANCH_NAME) != '' GROUP BY name ORDER BY metric_value DESC,name ASC`)
      ]);
      serviceLeaders = { regions: serviceRegions, branches: serviceBranches };
    }
    res.json({from,to,region,branch,category,service,metrics,trend,deviceRegion,deviceBranch,regionLeader,serviceLeaders});
  } catch(e) { sendDataError(res,e,"Digital Services"); }
});

async function loadDeviceUtilization(from,to,req,region="All",branch="All",byBranch=false,applyBranch=false) {
  const scope = scopeFor(req);
  const filters = scope + selectedRegion(region) + (applyBranch ? selectedBranch(branch) : "");
  const u = tableName(TABLES.deviceUsage), a = tableName(TABLES.deviceAllocation);
  const fromStr=from, toStr=to;
  if (byBranch) {
    const allocationColumns = await rows(`DESCRIBE TABLE ${a}`);
    const availableColumns = new Set(allocationColumns.map(c=>String(c.name||"").toUpperCase()));
    const allocationCodeColumn = availableColumns.has("BRANCH_CODE") ? "BRANCH_CODE" : (availableColumns.has("SOLID") ? "SOLID" : null);
    if (!allocationCodeColumn) return [];
    const sql = `WITH daily_used AS (
      SELECT TXN_DT,trim(REGION_NAME) AS REGION_NAME,trim(SOLID) AS BRANCH_CODE,trim(BRANCH_NAME) AS BRANCH_NAME,
      uniqExact(DEVICE) AS devices_used_that_day FROM ${u}
      WHERE TXN_DT BETWEEN toDate('${fromStr}') AND toDate('${toStr}') ${filters}
      GROUP BY TXN_DT,REGION_NAME,SOLID,BRANCH_NAME HAVING sum(USAGE_DELTA)>0
    ), avg_used AS (
      SELECT REGION_NAME,BRANCH_CODE,BRANCH_NAME,round(avg(devices_used_that_day)) AS avg_devices_used FROM daily_used GROUP BY REGION_NAME,BRANCH_CODE,BRANCH_NAME
    ), allocated AS (
      SELECT trim(REGION_NAME) AS REGION_NAME,trim(${allocationCodeColumn}) AS BRANCH_CODE,trim(BRANCH_NAME) AS BRANCH_NAME,sum(DEVICE_DELTA) AS total_allocated
      FROM ${a} WHERE 1=1 ${filters} GROUP BY REGION_NAME,${allocationCodeColumn},BRANCH_NAME
    )
    SELECT a.REGION_NAME,a.BRANCH_CODE,a.BRANCH_NAME,a.total_allocated AS TOTAL_ALLOCATED,coalesce(u.avg_devices_used,0) AS AVG_DEVICES_USED,
    round(coalesce(u.avg_devices_used,0)/nullIf(a.total_allocated,0)*100,2) AS UTILIZATION_PCT
    FROM allocated a LEFT JOIN avg_used u ON a.REGION_NAME=u.REGION_NAME AND a.BRANCH_CODE=u.BRANCH_CODE ORDER BY UTILIZATION_PCT DESC`;
    return await rows(sql);
  }
  const sql = `WITH daily_used AS (
    SELECT TXN_DT,REGION_NAME,uniqExact(DEVICE) AS devices_used_that_day FROM ${u}
    WHERE TXN_DT BETWEEN toDate('${fromStr}') AND toDate('${toStr}') ${filters}
    GROUP BY TXN_DT,REGION_NAME HAVING sum(USAGE_DELTA)>0
  ), avg_used AS (
    SELECT REGION_NAME,round(avg(devices_used_that_day)) AS avg_devices_used FROM daily_used GROUP BY REGION_NAME
  ), allocated AS (
    SELECT REGION_NAME,sum(DEVICE_DELTA) AS total_allocated FROM ${a} WHERE 1=1 ${filters} GROUP BY REGION_NAME
  )
  SELECT a.REGION_NAME,a.total_allocated AS TOTAL_ALLOCATED,coalesce(u.avg_devices_used,0) AS AVG_DEVICES_USED,
  round(coalesce(u.avg_devices_used,0)/nullIf(a.total_allocated,0)*100,2) AS UTILIZATION_PCT
  FROM allocated a LEFT JOIN avg_used u ON a.REGION_NAME=u.REGION_NAME ORDER BY UTILIZATION_PCT DESC`;
  return await rows(sql);
}

app.use((error, _req, res, _next) => {
  logError("HTTP request processing failed", error);
  const invalidJson = error?.type === "entity.parse.failed";
  res.status(invalidJson ? 400 : 500).json({
    code: invalidJson ? "INVALID_REQUEST" : "INTERNAL_ERROR",
    error: invalidJson
      ? "The request could not be understood. Please check your input."
      : "Something went wrong. Please try again later."
  });
});

async function startServer() {
  try {
    // Same five-column lock history expected by the Streamlit implementation.
    await command(`
      CREATE TABLE IF NOT EXISTS IOB.login_lock
      (
        emp_id String,
        failed_attempts UInt8,
        locked_until Nullable(DateTime),
        status LowCardinality(String),
        updated_at DateTime DEFAULT now()
      )
      ENGINE = MergeTree
      ORDER BY (emp_id, updated_at)
    `);
    logger.info("Login lock table verified", { table: TABLES.loginLock });
  } catch (error) {
    logError("Could not create or verify login lock table", error, { table: TABLES.loginLock });
  }
  app.listen(PORT,"0.0.0.0",()=>logger.info("Application started", { port: PORT, clickhouseHost: HOST }));
}
startServer();
process.on("SIGINT",async()=>{await ch.close();process.exit(0);});
process.on("SIGTERM",async()=>{await ch.close();process.exit(0);});
