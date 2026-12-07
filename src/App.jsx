import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Camera,
  Maximize2,
  X,
  BarChart3,
  Building2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Database,
  DoorOpen,
  Eye,
  EyeOff,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  Sun,
  Users,
  UserRound,
  ShieldCheck,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const NAV = [
  "Main Dashboard",
  "Regional Summary",
  "Customer Demographics",
  "Digital Services",
];
const COLORS = [
  "#1f5fae",
  "#2878c8",
  "#3996d8",
  "#66acd9",
  "#94c9e6",
  "#e5a83b",
  "#e47755",
  "#7c69c9",
];
const fmt = (v) =>
  Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const dateStr = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const openDatePicker = (event) => {
  if (typeof event.currentTarget.showPicker === "function") {
    event.currentTarget.showPicker();
  }
};
const today = dateStr(new Date());
const normalizeDateKey = (value) => {
  if (value instanceof Date) return dateStr(value);
  const raw = String(value ?? "").trim();
  if (/^\d{8}$/.test(raw)) return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? "" : dateStr(parsed);
};
const yearAgo = (() => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 1);
  return dateStr(d);
})();
const API_ERROR_MESSAGES = {
  INVALID_CREDENTIALS:
    "The employee ID or password is incorrect. Check your details and try again.",
  LOGIN_UNAVAILABLE:
    "Sign-in is temporarily unavailable. Please try again later.",
  SESSION_EXPIRED: "Your session has expired. Please sign in again.",
  INVALID_DATE_RANGE: "Please select a valid date range and try again.",
  DATA_UNAVAILABLE:
    "This information is temporarily unavailable. Please try again later.",
};
function apiErrorMessage(status, code, isLogin) {
  if (Object.prototype.hasOwnProperty.call(API_ERROR_MESSAGES, code))
    return API_ERROR_MESSAGES[code];
  if (isLogin) {
    if (status === 401) return API_ERROR_MESSAGES.INVALID_CREDENTIALS;
    if (status === 400)
      return "Enter your employee ID and password to continue.";
    if (status >= 500)
      return API_ERROR_MESSAGES.LOGIN_UNAVAILABLE;
    return API_ERROR_MESSAGES.INVALID_CREDENTIALS;
  }
  if (status === 401) return API_ERROR_MESSAGES.SESSION_EXPIRED;
  if (status === 403)
    return "You don't have permission to view this information.";
  if (status === 400)
    return "Please check your selected dates and filters, then try again.";
  if (status === 404)
    return "The requested information is not available right now.";
  if (status >= 500)
    return "We couldn't load this information. Please try again later.";
  return "Your request couldn't be completed. Please try again.";
}
const API = async (url, options = {}) => {
  let response;
  try {
    response = await fetch(url, {
      credentials: "include",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw Object.assign(
      new Error("Unable to connect to the application. Check your connection and try again."),
      { status: 0 },
    );
  }
  const data = await response.json().catch(() => ({}));
  const isLogin = url.startsWith("/api/auth/login");
  if (response.status === 401 && !isLogin) {
    window.dispatchEvent(new Event("iob-session-expired"));
    throw Object.assign(
      new Error(apiErrorMessage(response.status, data.code, false)),
      { unauthenticated: true, status: response.status },
    );
  }
  if (!response.ok)
    throw Object.assign(
      new Error(apiErrorMessage(response.status, data.code, isLogin)),
      { status: response.status },
    );
  if (!data || typeof data !== "object")
    throw new Error("We couldn't read the response. Please try again.");
  if (isLogin && (!data.authenticated || !data.user))
    throw new Error("We couldn't complete sign-in. Please try again.");
  return data;
};

export default function App() {
  const [user, setUser] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authError, setAuthError] = useState("");
  const [page, setPage] = useState("Main Dashboard");
  const [dark, setDark] = useState(false);

  useEffect(() => {
    API("/api/auth/me")
      .then((d) => {
        if (d.authenticated) setUser(d.user);
      })
      .catch((error) => {
        if (!error.unauthenticated) setAuthError(error.message);
      })
      .finally(() => setAuthChecked(true));
  }, []);
  useEffect(() => {
    const handleSessionExpired = () => {
      setUser(null);
      setPage("Main Dashboard");
      setAuthError(API_ERROR_MESSAGES.SESSION_EXPIRED);
    };
    window.addEventListener("iob-session-expired", handleSessionExpired);
    return () =>
      window.removeEventListener("iob-session-expired", handleSessionExpired);
  }, []);

  const login = async (empId, password) => {
    const d = await API("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ empId, password }),
    });
    setUser(d.user);
    setAuthError("");
    setPage("Main Dashboard");
  };
  const logout = async () => {
    try {
      await API("/api/auth/logout", { method: "POST" });
      setAuthError("");
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setUser(null);
      setPage("Main Dashboard");
    }
  };
  if (!authChecked)
    return (
      <div className="boot-screen">
        <RefreshCw className="spin" /> Checking session…
      </div>
    );
  if (!user)
    return (
      <Login
        onLogin={login}
        dark={dark}
        initialError={authError}
        onTheme={() => setDark((v) => !v)}
      />
    );

  return (
    <div className={`app-shell ${dark ? "dark" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <img src="/iob-logo.png?v=2" alt="Indian Overseas Bank" />
          </div>
        </div>
        <nav className="primary-nav" aria-label="Main navigation">
          {NAV.map((name, i) => (
            <button
              key={name}
              className={`nav-item ${page === name ? "active" : ""}`}
              onClick={() => setPage(name)}
              title={name}
              aria-current={page === name ? "page" : undefined}
            >
              {i === 0 ? (
                <LayoutDashboard size={18} />
              ) : i === 1 ? (
                <Building2 size={18} />
              ) : i === 2 ? (
                <Users size={18} />
              ) : (
                <Activity size={18} />
              )}{" "}
              {name}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="side-user">
            <div className="avatar">
              {user.empId?.slice(0, 1)?.toUpperCase()}
            </div>
            <div>
              <b>{user.empId}</b>
              <small>{user.region || "Central access"}</small>
            </div>
          </div>
          <button className="logout-button" onClick={logout}>
            <LogOut size={15} /> Logout
          </button>
        </div>
      </aside>
      <main className="main-content">
        <header className="topbar">
          <div>
            <h1>
              {page === "Main Dashboard" || page === "Regional Summary"
                ? "Real Time Insights - TAB BANKING"
                : page === "Digital Services"
                  ? "Digital Services & Customer Journeys Overview"
                  : "Customer Demographics"}
            </h1>
          </div>
          <div className="top-actions">
            <button
              className="icon-button"
              aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
              title={dark ? "Switch to light mode" : "Switch to dark mode"}
              onClick={() => setDark((v) => !v)}
            >
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>
        </header>
        {page === "Main Dashboard" && <MainDashboard user={user} />}
        {page === "Regional Summary" && <RegionalSummary />}
        {page === "Customer Demographics" && <Demographics />}
        {page === "Digital Services" && <DigitalServices user={user} />}
        <footer className="footer">
          Rendered: <Timestamp /> | v11.0-secure
        </footer>
      </main>
    </div>
  );
}

function Timestamp({ format = "date-time" }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const value = format === "time"
    ? now.toLocaleTimeString("en-GB", { hour12: false })
    : now.toLocaleString("en-CA", { hour12: false }).replace(",", "");
  return <time dateTime={now.toISOString()}>{value}</time>;
}

function Login({ onLogin, dark, initialError, onTheme }) {
  const [empId, setEmpId] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError || "");
  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onLogin(empId.trim(), password);
    } catch (err) {
      setError(err.message || "We couldn't sign you in. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`login-page ${dark ? "dark" : ""}`}>
      <div className="login-shell">
        <section className="login-visual">
          <div className="login-visual-top">
            <div className="login-identity">
              <div className="login-logo">
                <img src="/iob-logo.png?v=2" alt="Indian Overseas Bank" />
              </div>
            </div>
            <div className="secure-badge"><ShieldCheck size={14} /> Secure workspace</div>
          </div>
          <div className="login-visual-copy">
            <span className="login-overline">BANKING INTELLIGENCE</span>
            <h2>Every branch.<br />One clearer view.</h2>
            <p>Explore real-time performance and customer insights across your banking network.</p>
          </div>
          <div className="login-art" aria-hidden="true">
            <div className="login-orbit orbit-outer" />
            <div className="login-orbit orbit-inner" />
            <div className="login-orbit-core"><Activity size={27} /></div>
            <div className="login-art-card login-art-card-top">
              <span className="art-card-dot" /> DATA INSIGHTS
              <div className="art-mini-bars"><i /><i /><i /><i /><i /><i /><i /></div>
            </div>
            <div className="login-art-card login-art-card-bottom">
              <span className="art-card-label">NETWORK VIEW</span>
              <strong>Branch activity</strong>
              <span className="art-card-line"><i /></span>
            </div>
          </div>
          <div className="login-visual-footer"><span>IOB · TAB Banking</span><span>Authorized personnel only</span></div>
        </section>
        <section className="login-panel">
          <button className="theme-login" onClick={onTheme} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Switch to light mode" : "Switch to dark mode"}>
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <div className="login-card">
            <div className="login-heading">
              <span className="login-form-kicker">WELCOME</span>
              <h1>Sign in to your account</h1>
              <p>Use your employee credentials to continue.</p>
            </div>
            <form onSubmit={submit}>
              <label htmlFor="employee-id">Employee ID</label>
              <div className="login-input-wrap">
                <UserRound size={17} aria-hidden="true" />
                <input
                  id="employee-id"
                  value={empId}
                  onChange={(e) => setEmpId(e.target.value)}
                  autoComplete="username"
                  placeholder="Enter your employee ID"
                  required
                />
              </div>
              <label htmlFor="employee-password">Password</label>
              <div className="login-input-wrap">
                <LockKeyhole size={17} aria-hidden="true" />
                <input
                  id="employee-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  required
                />
                <button
                  className="login-password-toggle"
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
              {error && <div className="login-error" role="alert">{error}</div>}
              <button className="login-submit" disabled={busy}>
                <span>{busy ? "Authenticating…" : "Sign in"}</span>
                {!busy && <ArrowRight size={17} />}
              </button>
            </form>
            <div className="login-foot"><ShieldCheck size={14} /> Protected access for IOB personnel</div>
          </div>
        </section>
      </div>
    </div>
  );
}

function useAutoData(url, deps = []) {
  const [data, setData] = useState(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const hasLoadedRef = useRef(false);
  const activeRequestRef = useRef(null);
  const retryTimerRef = useRef(null);
  const retryCountRef = useRef(0);
  const load = useCallback(async () => {
    if (document.visibilityState === "hidden" || activeRequestRef.current)
      return;
    const controller = new AbortController();
    activeRequestRef.current = controller;
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const d = await API(url, { signal: controller.signal });
      if (activeRequestRef.current !== controller) return;
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      retryCountRef.current = 0;
      setData(d);
      setError("");
    } catch (e) {
      if (controller.signal.aborted || activeRequestRef.current !== controller)
        return;
      if (!hasLoadedRef.current) {
        setData(null);
      }
      setError(e.message || "We couldn't load this information. Please try again.");
      if (!e.unauthenticated && (!e.status || e.status >= 500)) {
        const delay = Math.min(30000, 3000 * 2 ** retryCountRef.current);
        retryCountRef.current += 1;
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          load();
        }, delay);
      }
    } finally {
      if (activeRequestRef.current === controller) {
        activeRequestRef.current = null;
        hasLoadedRef.current = true;
        setLoading(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);
  useEffect(() => {
    load();
    const refreshWhenVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      load();
    };
    window.addEventListener("iob-refresh", refreshWhenVisible);
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    const autoRefresh = url.startsWith("/api/dashboard/main") ||
      url.startsWith("/api/dashboard/digital-services?");
    const timer = autoRefresh ? window.setInterval(load, 10000) : null;
    return () => {
      window.removeEventListener("iob-refresh", refreshWhenVisible);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      if (timer) window.clearInterval(timer);
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      activeRequestRef.current?.abort();
      activeRequestRef.current = null;
    };
  }, [load, url]);
  return { data, loading, error, reload: load };
}
function Panel({ title, children, extra, expandable = false }) {
  const [expanded, setExpanded] = useState(false);
  const toggleExpanded = useCallback(
    () => setExpanded((value) => !value),
    [],
  );
  const closeExpanded = useCallback(() => setExpanded(false), []);
  const content =
    expandable && isValidElement(children)
      ? cloneElement(children, { expanded, closeExpanded })
      : children;

  return (
    <section className={`panel ${expanded ? "is-expanded" : ""}`}>
      <div className="panel-heading">
        <h2>{title}</h2>
        {extra}
        {expandable && (
          <button
            type="button"
            className="panel-expand-button"
            onClick={toggleExpanded}
            aria-expanded={expanded}
            title={expanded ? "Close expanded table" : "Expand table"}
            aria-label={expanded ? "Close expanded table" : "Expand table"}
          >
            {expanded ? <X size={15} /> : <Maximize2 size={14} />}
          </button>
        )}
      </div>
      <div className="panel-body">{content}</div>
    </section>
  );
}
function NoDataMessage({ children = "No records found for the selected filters.", compact = false }) {
  return (
    <div className={`no-data-message ${compact ? "compact" : ""}`} role="status">
      <AlertCircle size={17} strokeWidth={1.8} />
      <span>{children}</span>
    </div>
  );
}
function ErrorMessage({ children }) {
  return (
    <div className="error-banner" role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}
function hasMeaningfulData(data, valueKey = "value") {
  return Array.isArray(data) && data.some((row) => {
    const value = Number(row?.[valueKey]);
    return Number.isFinite(value) && Math.abs(value) > 0;
  });
}
function Notice({ loading, error, empty, children }) {
  if (loading)
    return (
      <div className="empty-state">
        <RefreshCw className="spin" /> Loading…
      </div>
    );
  if (empty)
    return error
      ? <ErrorMessage>{error}</ErrorMessage>
      : <NoDataMessage>No records found for the selected filters.</NoDataMessage>;
  return (
    <>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {children}
    </>
  );
}
function Kpi({ label, value, icon }) {
  return (
    <div className="metric-card">
      <div className="metric-icon">{icon}</div>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{fmt(value)}</div>
    </div>
  );
}
function ChartCard({ title, children }) {
  const cardRef = useRef(null);
  const viewportRef = useRef(null);
  const [hasChart, setHasChart] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!expanded) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded]);

  useEffect(() => {
    const node = cardRef.current;
    if (!node) return undefined;
    const update = () => setHasChart(!!node.querySelector(".chart-viewport svg"));
    update();
    const observer = new MutationObserver(update);
    observer.observe(node, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [children]);

  const downloadPng = async () => {
    const source = viewportRef.current?.querySelector("svg");
    if (!source) return;
    const clone = source.cloneNode(true);
    const bounds = source.getBoundingClientRect();
    const width = Math.max(600, Math.ceil(bounds.width));
    const height = Math.max(350, Math.ceil(bounds.height));
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", String(width));
    clone.setAttribute("height", String(height));
    const originalNodes = [source, ...source.querySelectorAll("*")];
    const clonedNodes = [clone, ...clone.querySelectorAll("*")];
    originalNodes.forEach((node, index) => {
      const target = clonedNodes[index];
      if (!target) return;
      const computed = window.getComputedStyle(node);
      const styleText = [
        "fill", "stroke", "stroke-width", "font-family", "font-size",
        "font-weight", "opacity", "text-anchor", "dominant-baseline"
      ].map((key) => `${key}:${computed.getPropertyValue(key)}`).join(";");
      target.setAttribute("style", `${target.getAttribute("style") || ""};${styleText}`);
    });
    const xml = new XMLSerializer().serializeToString(clone);
    const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = width * 2;
        canvas.height = height * 2;
        const context = canvas.getContext("2d");
        context.scale(2, 2);
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);
        URL.revokeObjectURL(url);
        const anchor = document.createElement("a");
        anchor.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "chart"}.png`;
        anchor.href = canvas.toDataURL("image/png");
        anchor.click();
      };
      image.onerror = () => URL.revokeObjectURL(url);
      image.src = url;
    } catch {
      URL.revokeObjectURL(url);
    }
  };

  return (
    <div className={`chart-card ${expanded ? "is-expanded" : ""}`} ref={cardRef}>
      <div className="chart-card-heading">
      <h3 title={title}>{title}</h3>
        {hasChart && (
          <div className="chart-toolbar" aria-label={`${title} chart tools`}>
            <button title="Download plot as PNG" onClick={downloadPng}><Camera size={14}/></button>
            <button
              title={expanded ? "Close" : "Expand"}
              aria-label={expanded ? "Close" : "Expand"}
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? <X size={14}/> : <Maximize2 size={14}/>}
            </button>
          </div>
        )}
      </div>
      <div
        className={`chart-viewport ${hasChart ? "has-chart" : ""}`}
        ref={viewportRef}
      >
        <div className="chart-transform">
          {children}
        </div>
      </div>
    </div>
  );
}
function ChartTooltip({ active, payload, label, nameField, valueField, hideLabel = false, dateValueMode = false }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      {!hideLabel && label != null && <b>{dateValueMode ? String(label).slice(0, 7) : label}</b>}
      {payload.map((p, i) => (
        <div key={i}>
          {dateValueMode ? fmt(p.value) : nameField || valueField ? (
            <>
              {nameField || p.dataKey}: {p.payload?.name ?? label ?? p.name ?? ""}<br />
              {valueField || p.dataKey}: {fmt(p.value)}
            </>
          ) : (
            <>{p.name || p.dataKey}: {fmt(p.value)}</>
          )}
        </div>
      ))}
    </div>
  );
}
function DataTable({ rows, columns, expanded = false, closeExpanded }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const filteredRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return rows || [];
    return (rows || []).filter((row) =>
      columns.some((column) =>
        String(row[column.key] ?? "").toLocaleLowerCase().includes(query),
      ),
    );
  }, [columns, rows, search]);
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filteredRows.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );
  const firstRow = filteredRows.length ? (currentPage - 1) * pageSize + 1 : 0;
  const lastRow = Math.min(currentPage * pageSize, filteredRows.length);

  useEffect(() => {
    if (!expanded) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") closeExpanded?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeExpanded, expanded]);

  return (
    <div className="data-table-panel">
      <div className="data-table-toolbar">
        <label className="data-table-search">
          <span className="sr-only">Search table rows</span>
          <Search className="data-table-search-icon" size={15} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Search"
          />
        </label>
        <span className="data-table-count" aria-live="polite">
          {filteredRows.length
            ? `Showing ${firstRow}–${lastRow} of ${filteredRows.length} rows`
            : "0 rows"}
        </span>
      </div>
      <div className="data-table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageRows.length ? (
              pageRows.map((r, i) => (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c.key}>
                      {r[c.key] === null || r[c.key] === undefined
                        ? "—"
                        : typeof r[c.key] === "number"
                          ? fmt(r[c.key])
                          : String(r[c.key])}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={columns.length} className="table-empty-cell">
                  {rows?.length ? "No rows match your search." : (
                    <NoDataMessage compact>No records found for the selected filters.</NoDataMessage>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="data-table-pagination">
        <label>
          Rows per page
          <select
            value={pageSize}
            onChange={(event) => {
              setPageSize(Number(event.target.value));
              setPage(1);
            }}
          >
            {[10, 25, 50, 100].map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </label>
        <div className="data-table-page-controls">
          <span>Page {currentPage} of {pageCount}</span>
          <button
            type="button"
            onClick={() => setPage((value) => Math.max(1, value - 1))}
            disabled={currentPage === 1}
            aria-label="Previous page"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
            disabled={currentPage === pageCount}
            aria-label="Next page"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

function MainDashboard({ user }) {
  const { data, loading, error } = useAutoData("/api/dashboard/main");
  const central = user.isCentral;
  const r = data?.regions || [],
    b = data?.branches || [],
    d = data?.demographics || [],
    s = data?.schemes || [];
  const current = new Date();
  const day = dateStr(current);
  const todayRegions = r.filter((x) => normalizeDateKey(x.TXN_DT) === day);
  const todayBranches = b.filter((x) => normalizeDateKey(x.TXN_DT) === day);
  const activeRegions = new Set(
    todayRegions
      .filter((x) => Number(x.AccountsCreated) > 0)
      .map((x) => x.REGION_NAME),
  ).size;
  const activeBranches = new Set(
    todayBranches
      .filter((x) => Number(x.AccountsCreated) > 0)
      .map((x) => x.BRANCH_NAME),
  ).size;
  // Values are calculated by the API from the same `regions` rows and
  // date.today()-based seven-day reindexing used in Streamlit page1.py.
  const daily7 = useMemo(() => {
    const daily = data?.regionGauge?.daily || [];
    return daily.map((point, index) => ({
      date: point.day,
      value: Number(point.total || 0),
      rollingAvg: daily.slice(Math.max(0, index - 6), index + 1)
        .reduce((sum, item) => sum + Number(item.total || 0), 0) /
        daily.slice(Math.max(0, index - 6), index + 1).length,
    }));
  }, [data?.regionGauge]);
  const monthData = useMemo(() => {
    const map = {};
    r.forEach((x) => {
      const k = String(x.TXN_DT).slice(0, 7);
      map[k] = (map[k] || 0) + Number(x.AccountsCreated || 0);
    });
    return Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([month, value]) => ({ month, value }));
  }, [r]);
  const todayRegionData = useMemo(
    () =>
      sumBy(todayRegions, "REGION_NAME", "AccountsCreated").sort(
        (a, b) => b.value - a.value,
      ),
    [data],
  );
  const todayBranchData = useMemo(
    () =>
      sumBy(todayBranches, "BRANCH_NAME", "AccountsCreated").sort(
        (a, b) => b.value - a.value,
      ),
    [data],
  );
  const branchDaily30 = useMemo(() => {
    // Match Streamlit page1.py: reindex the 30 calendar dates with zeroes,
    // sum the final seven daily totals, and average all 30 daily totals.
    const anchor = normalizeDateKey(data?.dbToday) || today;
    const anchorDate = new Date(`${anchor}T12:00:00`);
    const map = {};
    for (let i = 29; i >= 0; i--) {
      const dt = new Date(anchorDate);
      dt.setDate(dt.getDate() - i);
      map[dateStr(dt)] = 0;
    }
    (data?.branchGaugeDays || []).forEach((row) => {
      const key = normalizeDateKey(row.day);
      if (key in map) map[key] = Number(row.total || 0);
    });
    const values = Object.values(map);
    return {
      sevenDayTotal: values.slice(-7).reduce((sum, value) => sum + value, 0),
      thirtyDayAverage: values.reduce((sum, value) => sum + value, 0) / 30,
    };
  }, [data?.branchGaugeDays, data?.dbToday]);
  const demoIncome = sumBy(d, "INCOMESOURCE", "TOTAL_CUSTOMERS"),
    demoEmp = sumBy(d, "EMPLOYMENTSTATUS", "TOTAL_CUSTOMERS"),
    demoEdu = sumBy(d, "EDUQUALIFICATION", "TOTAL_CUSTOMERS");
  const schemeQuarter = useMemo(() => {
    const fyNow =
      current.getMonth() >= 3
        ? current.getFullYear()
        : current.getFullYear() - 1;
    const fyPrev = fyNow - 1;
    const wanted = [
      `Q2 FY${fyPrev}`,
      `Q3 FY${fyPrev}`,
      `Q4 FY${fyPrev}`,
      `Q1 FY${fyNow}`,
      `Q2 FY${fyNow}`,
      `Q3 FY${fyNow}`,
    ];
    const sums = {};
    s.forEach((x) => {
      const dt = new Date(String(x.TXN_DT).slice(0, 10) + "T00:00:00");
      if (Number.isNaN(dt.getTime())) return;
      const fy = dt.getMonth() >= 3 ? dt.getFullYear() : dt.getFullYear() - 1;
      const q =
        dt.getMonth() >= 3 && dt.getMonth() <= 5
          ? "Q1"
          : dt.getMonth() >= 6 && dt.getMonth() <= 8
            ? "Q2"
            : dt.getMonth() >= 9 && dt.getMonth() <= 11
              ? "Q3"
              : "Q4";
      const key = `${q} FY${fy}`;
      sums[key] = (sums[key] || 0) + Number(x.AccountsCreated || 0);
    });
    return wanted.map((quarter) => ({ quarter, value: sums[quarter] || 0 }));
  }, [s]);
  return (
    <div className="page-content">
      <Notice loading={loading} error={error} empty={!data}>
        <div className="kpi-grid">
          <Kpi label="Total Accounts" value={data?.total} icon={<Users />} />
          <Kpi
            label="Today's Accounts"
            value={data?.today}
            icon={<Activity />}
          />
          <Kpi
            label="Active Regions"
            value={activeRegions}
            icon={<Building2 />}
          />
          <Kpi
            label="Active Branches Today"
            value={activeBranches}
            icon={<Database />}
          />
        </div>
        {central && (
          <>
          <h2 className="section-title">Region Leaderboards</h2>
          <div className="chart-grid three">
            <ChartCard title="Top 5 Regions (Today)">
              <SimpleBar
                data={todayRegionData.slice(0, 5).reverse()}
                nameKey="name"
                valueKey="value"
                color="#2878c8"
                xAxisLabel="AccountsCreated"
                yAxisLabel="REGION_NAME"
                hideCategoryTicks
                tooltipNameField="REGION_NAME"
                tooltipValueField="AccountsCreated"
              />
            </ChartCard>
            <ChartCard title="Bottom 5 Regions (Today)">
              <SimpleBar
                data={todayRegionData.slice(-5)}
                nameKey="name"
                valueKey="value"
                color="#e47755"
                xAxisLabel="AccountsCreated"
                yAxisLabel="REGION_NAME"
                hideCategoryTicks
                tooltipNameField="REGION_NAME"
                tooltipValueField="AccountsCreated"
              />
            </ChartCard>
            <ChartCard title="Today vs 7-Day Avg">
              <Gauge
                value={Number(data?.regionGauge?.today ?? 0)}
                reference={Number(data?.regionGauge?.average ?? 0)}
                max={Math.max(8000, Number(data?.regionGauge?.average ?? 0), Number(data?.regionGauge?.today ?? 0))}
              />
            </ChartCard>
          </div>
          </>
        )}
        <h2 className="section-title">Branch Leaderboards</h2>
        <div className="chart-grid three">
          <ChartCard title="Top 5 Branches (Today)">
            <SimpleBar
              data={todayBranchData.slice(0, 5).reverse()}
              nameKey="name"
              valueKey="value"
              color="#2878c8"
              xAxisLabel="AccountsCreated"
              yAxisLabel="BRANCH_NAME"
              hideCategoryTicks
              tooltipNameField="BRANCH_NAME"
              tooltipValueField="AccountsCreated"
            />
          </ChartCard>
          <ChartCard title="Bottom 5 Branches (Today)">
            <SimpleBar
              data={todayBranchData.slice(-5)}
              nameKey="name"
              valueKey="value"
              color="#e47755"
              xAxisLabel="AccountsCreated"
              yAxisLabel="BRANCH_NAME"
              hideCategoryTicks
              tooltipNameField="BRANCH_NAME"
              tooltipValueField="AccountsCreated"
            />
          </ChartCard>
          <ChartCard title="7-Day vs 30-Day Avg">
            <Gauge
              value={branchDaily30.sevenDayTotal}
              reference={branchDaily30.thirtyDayAverage}
              max={Math.max(branchDaily30.sevenDayTotal, branchDaily30.thirtyDayAverage * 1.5, 10)}
            />
          </ChartCard>
        </div>
        <h2 className="section-title">Account Creation Trends</h2>
        <div className="chart-grid three">
          <ChartCard title="7-Day Trend">
            {hasMeaningfulData(daily7, "value") ? (
              <ResponsiveContainer>
                <LineChart data={daily7}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" label={{ value: "Date", position: "insideBottom", offset: -4 }} />
                  <YAxis label={{ value: "Accounts", angle: -90, position: "insideLeft" }} />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend align="right" verticalAlign="top" height={26} />
                  <Line
                    dataKey="value"
                    name="Daily accounts"
                    stroke="#2878c8"
                    strokeWidth={2}
                    dot
                  />
                  <Line
                    dataKey="rollingAvg"
                    name="7-day rolling average"
                    stroke="#e5a83b"
                    strokeWidth={2}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <NoDataMessage compact>Not enough data for the 7-day trend.</NoDataMessage>
            )}
          </ChartCard>
          <ChartCard title="Last 6 Months">
            {hasMeaningfulData(monthData, "value") ? (
              <div className="bar-axis-chart">
                <ResponsiveContainer>
                  <BarChart data={monthData} margin={{ top: 8, right: 12, bottom: 12, left: 18 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis
                      dataKey="month"
                      interval={0}
                      tickFormatter={formatMonthAxisLabel}
                      angle={-25}
                      textAnchor="end"
                      tick={{ fontSize: 9 }}
                      tickMargin={6}
                      height={46}
                    />
                    <YAxis label={{ value: "Accounts", angle: -90, position: "insideLeft" }} />
                    <Tooltip content={<ChartTooltip />} />
                    <Bar dataKey="value" name="AccountsCreated" fill="#2878c8" barSize={20} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
                <div className="simplebar-x-axis-label">Month</div>
              </div>
            ) : (
              <NoDataMessage compact>No six-month aggregated data available.</NoDataMessage>
            )}
          </ChartCard>
          <ChartCard title="Quarterly Summary">
            {hasMeaningfulData(schemeQuarter, "value") ? (
              <div className="bar-axis-chart">
                <ResponsiveContainer>
                  <BarChart data={schemeQuarter} margin={{ top: 8, right: 12, bottom: 12, left: 18 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis
                      dataKey="quarter"
                      interval={0}
                      tickFormatter={formatQuarterAxisLabel}
                      angle={-25}
                      textAnchor="end"
                      tick={{ fontSize: 9 }}
                      tickMargin={6}
                      height={46}
                    />
                    <YAxis label={{ value: "Accounts Created", angle: -90, position: "insideLeft" }} />
                    <Tooltip content={<ChartTooltip />} />
                    <Bar dataKey="value" name="AccountsCreated" fill="#2878c8" barSize={20} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
                <div className="simplebar-x-axis-label">Quarter</div>
              </div>
            ) : (
              <NoDataMessage compact>No quarterly scheme data available.</NoDataMessage>
            )}
          </ChartCard>
        </div>
        <h2 className="section-title">Customer Demographics Insights</h2>
        <div className="chart-grid demographics-grid">
          <ChartCard title="Income Source Distribution">
            <SimpleBar data={demoIncome} orientation="vertical" xAxisLabel="Income Source" yAxisLabel="Customers" tooltipNameField="INCOMESOURCE" tooltipValueField="TOTAL_CUSTOMERS" friendlyCategoryTicks />
          </ChartCard>
          <ChartCard title="Employment Status">
            <SimplePie data={demoEmp} />
          </ChartCard>
          <ChartCard title="Educational Qualification">
            <SimpleBar data={demoEdu} orientation="vertical" xAxisLabel="Education Level" yAxisLabel="Customers" tooltipNameField="EDUQUALIFICATION" tooltipValueField="TOTAL_CUSTOMERS" friendlyCategoryTicks />
          </ChartCard>
        </div>
      </Notice>
    </div>
  );
}
function sumBy(rows, key, value) {
  const m = {};
  rows.forEach((r) => {
    const k = String(r[key] ?? "Unknown");
    m[k] = (m[k] || 0) + Number(r[value] || 0);
  });
  return Object.entries(m).map(([name, value]) => ({ name, value }));
}
function formatAxisCategoryLabel(value) {
  return String(value ?? "")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .replace(/\bPuc\b/g, "PUC")
    .replace(/\bSslc\b/g, "SSLC");
}
function formatAxisCategoryTick(value) {
  const label = formatAxisCategoryLabel(value);
  return label.length > 20 ? `${label.slice(0, 19).trimEnd()}…` : label;
}
function formatMonthAxisLabel(value) {
  const match = String(value ?? "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return String(value ?? "");
  const month = Number(match[2]) - 1;
  const monthName = new Intl.DateTimeFormat("en", { month: "short" }).format(
    new Date(Number(match[1]), month, 1),
  );
  return `${monthName} '${match[1].slice(-2)}`;
}
function formatQuarterAxisLabel(value) {
  return String(value ?? "").replace(/^Q([1-4])\s*FY(\d{4})$/i, (_, quarter, year) =>
    `Q${quarter} '${year.slice(-2)}`,
  );
}
function SimpleBar({
  data,
  nameKey = "name",
  valueKey = "value",
  color = "#2878c8",
  xAxisLabel = "Transactions",
  yAxisLabel = "",
  orientation = "horizontal",
  tooltipNameField,
  tooltipValueField,
  hideCategoryTicks = false,
  friendlyCategoryTicks = false,
}) {
  if (!hasMeaningfulData(data, valueKey)) {
    return <NoDataMessage compact>No records available for this chart.</NoDataMessage>;
  }
  const vertical = orientation === "vertical";
  const tooltip = (
    <Tooltip
      content={
        <ChartTooltip
          nameField={tooltipNameField || nameKey}
          valueField={tooltipValueField || valueKey}
          hideLabel={vertical}
        />
      }
    />
  );
  const chart = (
    <ResponsiveContainer>
      <BarChart
        data={data}
        layout={vertical ? "horizontal" : "vertical"}
        margin={vertical
          ? {
              top: 12,
              right: friendlyCategoryTicks ? 8 : 16,
              bottom: 2,
              left: friendlyCategoryTicks ? 12 : 42,
            }
          : { top: 12, right: 24, bottom: 18, left: 22 }}
        barCategoryGap={friendlyCategoryTicks ? "35%" : "25%"}
      >
        <CartesianGrid strokeDasharray="3 3" vertical={vertical} horizontal={!vertical} />
        {vertical ? (
          <>
            <XAxis
              type="category"
              dataKey={nameKey}
              interval={Math.max(0, Math.ceil(data.length / 8) - 1)}
              angle={-35}
              textAnchor="end"
              tick={{ fontSize: friendlyCategoryTicks ? 9 : 10 }}
              tickMargin={8}
              height={62}
              axisLine={{ stroke: "#cbd5e1" }}
              tickLine={false}
              tickFormatter={formatAxisCategoryTick}
            />
            <YAxis
              type="number"
              width={friendlyCategoryTicks ? 40 : 48}
              tick={{ fontSize: 10, fill: "#718096" }}
              tickMargin={5}
              axisLine={false}
              tickLine={false}
            />
          </>
        ) : (
          <>
            <XAxis
              type="number"
              tick={{ fontSize: 10 }}
            />
            <YAxis
              type="category"
              dataKey={nameKey}
              width={hideCategoryTicks ? 40 : 112}
              tick={hideCategoryTicks ? false : { fontSize: 10 }}
              interval={0}
              label={yAxisLabel ? { value: yAxisLabel, angle: -90, position: "insideLeft", offset: 4 } : undefined}
            />
          </>
        )}
        {tooltip}
        <Bar
          dataKey={valueKey}
          fill={color}
          barSize={20}
          radius={vertical ? [5, 5, 0, 0] : [0, 5, 5, 0]}
        />
      </BarChart>
    </ResponsiveContainer>
  );
  return vertical ? (
    <div className="simplebar-vertical-wrap">
      {yAxisLabel && <div className="simplebar-y-axis-label">{yAxisLabel}</div>}
      <div className={`simplebar-vertical-chart ${friendlyCategoryTicks ? "demographics-ticks" : ""}`}>{chart}</div>
    </div>
  ) : (
    <div className="simplebar-horizontal-wrap">
      {chart}
      {xAxisLabel && <div className="simplebar-x-axis-label">{xAxisLabel}</div>}
    </div>
  );
}
function SimplePie({ data }) {
  if (!hasMeaningfulData(data)) {
    return <NoDataMessage compact>No records available for this chart.</NoDataMessage>;
  }
  const total = data.reduce((sum, item) => sum + Number(item.value || 0), 0);
  return (
    <div className="simple-pie-chart">
      <ResponsiveContainer className="simple-pie-plot">
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="50%"
            outerRadius="88%"
            label={false}
          >
            {data.map((_, i) => (
              <Cell key={i} fill={COLORS[i % COLORS.length]} />
            ))}
          </Pie>
          <Tooltip content={<ChartTooltip nameField="EMPLOYMENTSTATUS" valueField="TOTAL_CUSTOMERS" />} />
        </PieChart>
      </ResponsiveContainer>
      <div className="simple-pie-legend" aria-label="Employment status legend">
        {data.map((item, index) => {
          const value = Number(item.value || 0);
          const percent = total ? Math.round((value / total) * 100) : 0;
          return (
            <div className="simple-pie-legend-item" key={item.name || index}>
              <span
                className="simple-pie-legend-dot"
                style={{ backgroundColor: COLORS[index % COLORS.length] }}
              />
              <span>{formatAxisCategoryLabel(item.name)} {percent}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
function Gauge({ value, reference, max: maxValue }) {
  const current = Number(value || 0);
  const baseline = Number(reference || 0);
  const max = Math.max(Number(maxValue || 0), current, baseline, 1);
  const ratio = Math.min(1, Math.max(0, current / max));
  const referenceRatio = Math.min(1, Math.max(0, baseline / max));
  const delta = current - baseline;
  const angle = Math.PI - referenceRatio * Math.PI;
  const markerX1 = 120 + 91 * Math.cos(angle);
  const markerY1 = 122 - 91 * Math.sin(angle);
  const markerX2 = 120 + 111 * Math.cos(angle);
  const markerY2 = 122 - 111 * Math.sin(angle);
  const filledLength = 314 * ratio;
  return (
    <div className="gauge">
      <svg className="gauge-svg" viewBox="0 0 240 145" role="img" aria-label={`Current value ${fmt(current)}, delta ${fmt(delta)} versus reference average`}>
        <path d="M 20 122 A 100 100 0 0 1 220 122" fill="none" stroke="var(--border, #e5e7eb)" strokeWidth="14" strokeLinecap="round" />
        <path d="M 20 122 A 100 100 0 0 1 220 122" fill="none" stroke="#2878c8" strokeWidth="14" strokeLinecap="round" strokeDasharray={`${filledLength} 314`} />
        <line x1={markerX1} y1={markerY1} x2={markerX2} y2={markerY2} stroke="#e53935" strokeWidth="3" />
        <text x="120" y="92" textAnchor="middle" className="gauge-svg-value">{fmt(current)}</text>
        <text x="120" y="111" textAnchor="middle" className="gauge-svg-label" style={{ fill: delta >= 0 ? "#21bf73" : "#d9534f" }}>{delta >= 0 ? "▲" : "▼"} {Number.isInteger(delta) ? fmt(delta) : delta.toFixed(1)}</text>
      </svg>
    </div>
  );
}

function RegionalSummary() {
  const [region, setRegion] = useState("");
  const url = `/api/dashboard/region-summary${region !== "" ? `?region=${encodeURIComponent(region)}` : ""}`;
  const { data, loading, error } = useAutoData(url, [region]);
  const allRows = data?.all || [];
  const regions = [
    ...new Set(allRows.map((x) => String(x.REGION_NAME ?? ""))),
  ].sort();
  useEffect(() => {
    if (region === "" && regions.length) {
      setRegion(regions[0] === "" ? "__EMPTY__" : regions[0]);
    }
  }, [region, regions.join("|")]);
  const branchRows = region ? data?.branches || [] : allRows;
  const todayRows = data?.today || [];
  const visibleRegions = region
    ? [region === "__EMPTY__" ? "" : region]
    : regions;
  return (
    <div className="page-content">
      {visibleRegions.length > 0 && error && <ErrorMessage>{error}</ErrorMessage>}
      <Panel title="Choose Region">
        <div className="filter-grid one">
          <label>
            Region
            <select value={region} onChange={(e) => setRegion(e.target.value)}>
              {regions.map((r) => (
                <option key={r || "empty"} value={r === "" ? "__EMPTY__" : r}>
                  {r || "(Blank region)"}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Panel>
      {!visibleRegions.length ? (
        loading ? (
          <div className="empty-state"><RefreshCw className="spin" /> Loading region list…</div>
        ) : error ? (
          <ErrorMessage>{error}</ErrorMessage>
        ) : (
          <NoDataMessage>No regional summary records are available.</NoDataMessage>
        )
      ) : (
        visibleRegions.map((regionName) => {
          const regionBranches = region
            ? branchRows
            : branchRows.filter(
                (row) => String(row.REGION_NAME ?? "") === regionName,
              );
          const regionToday = region
            ? todayRows
            : todayRows.filter(
                (row) => String(row.REGION_NAME ?? "") === regionName,
              );
          const title = regionName || "(Blank region)";
          return (
            <section key={regionName || "__EMPTY__"}>
              <h2 className="section-title">{title}</h2>
              <div className="chart-grid two">
                <Panel title="Branch Table" expandable>
                  <DataTable
                    rows={regionBranches.map((r) => ({
                      ...r,
                      TOTAL_ACCOUNTS: r.SUCCESSFUL_ACCOUNTS,
                    }))}
                    columns={[
                      { key: "REGION_NAME", label: "Region" },
                      { key: "BRANCH_NAME", label: "Branch" },
                      { key: "TOTAL_ACCOUNTS", label: "Total Accounts" },
                    ]}
                  />
                </Panel>
                <ChartCard title="Branch Graph">
                  <SimpleBar
                    data={regionBranches.map((r) => ({
                      name: r.BRANCH_NAME,
                      value: Number(r.SUCCESSFUL_ACCOUNTS || 0),
                    }))}
                    orientation="vertical"
                    xAxisLabel="BRANCH_NAME"
                    yAxisLabel="SUCCESSFUL_ACCOUNTS"
                    tooltipNameField="BRANCH_NAME"
                    tooltipValueField="SUCCESSFUL_ACCOUNTS"
                  />
                </ChartCard>
              </div>
              <h3 className="section-title">
                Today's Successful Accounts — {title}
              </h3>
              <div className="chart-grid two">
                <Panel title="Today's Accounts - Table" expandable>
                  <DataTable
                    rows={regionToday.map((r) => ({
                      ...r,
                      TODAY_ACCOUNTS: r.SUCCESSFUL_ACCOUNTS,
                    }))}
                    columns={[
                      { key: "REGION_NAME", label: "Region" },
                      { key: "BRANCH_NAME", label: "Branch" },
                      { key: "TODAY_ACCOUNTS", label: "Today's Accounts" },
                    ]}
                  />
                </Panel>
                <ChartCard title="Today's Accounts - Graph">
                  <SimpleBar
                    data={regionToday.map((r) => ({
                      name: r.BRANCH_NAME,
                      value: Number(r.SUCCESSFUL_ACCOUNTS || 0),
                    }))}
                    orientation="vertical"
                    xAxisLabel="BRANCH_NAME"
                    yAxisLabel="SUCCESSFUL_ACCOUNTS"
                    tooltipNameField="BRANCH_NAME"
                    tooltipValueField="SUCCESSFUL_ACCOUNTS"
                  />
                </ChartCard>
              </div>
            </section>
          );
        })
      )}
      {loading && <div className="subtle-status">Loading region list…</div>}
    </div>
  );
}

function Demographics() {
  const [from, setFrom] = useState(yearAgo),
    [to, setTo] = useState(today);
  const { data, loading, error } = useAutoData(
    `/api/dashboard/demographics?from=${from}&to=${to}`,
    [from, to],
  );
  const rows = data?.rows || [];
  const income = sumBy(rows, "INCOMESOURCE", "TOTAL_CUSTOMERS"),
    employment = sumBy(rows, "EMPLOYMENTSTATUS", "TOTAL_CUSTOMERS"),
    education = sumBy(rows, "EDUQUALIFICATION", "TOTAL_CUSTOMERS");
  return (
    <div className="page-content">
      <div className="date-filter-panel">
        <div className="filter-grid two">
          <label>
            From Date
            <input
              type="date"
              value={from}
              max={today}
              min={`${new Date().getFullYear() - 10}-01-01`}
              onClick={openDatePicker}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            To Date
            <input
              type="date"
              value={to}
              max={today}
              min={`${new Date().getFullYear() - 10}-01-01`}
              onClick={openDatePicker}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
        </div>
      </div>
      <h2 className="section-title">Showing data from {from} to {to}</h2>
      {from > to ? (
        <NoDataMessage>From Date cannot be later than To Date.</NoDataMessage>
      ) : loading ? (
        <div className="empty-state"><RefreshCw className="spin" /> Loading…</div>
      ) : error ? (
        <ErrorMessage>{error}</ErrorMessage>
      ) : !rows.length ? (
        <NoDataMessage>No records found in this date range.</NoDataMessage>
      ) : (
        <div className="chart-grid demographics-grid">
          <ChartCard title="Income Source">
            <SimpleBar data={income} orientation="vertical" xAxisLabel="Income Source" yAxisLabel="Customers" tooltipNameField="INCOMESOURCE" tooltipValueField="TOTAL_CUSTOMERS" friendlyCategoryTicks />
          </ChartCard>
          <ChartCard title="Employment Status">
            <SimplePie data={employment} />
          </ChartCard>
          <ChartCard title="Education Level">
            <SimpleBar data={education} orientation="vertical" xAxisLabel="Education Level" yAxisLabel="Customers" tooltipNameField="EDUQUALIFICATION" tooltipValueField="TOTAL_CUSTOMERS" friendlyCategoryTicks />
          </ChartCard>
        </div>
      )}
    </div>
  );
}

function DigitalServices({ user }) {
  const [from, setFrom] = useState(today),
    [to, setTo] = useState(today),
    [region, setRegion] = useState("All"),
    [branch, setBranch] = useState("All"),
    [category, setCategory] = useState("All"),
    [service, setService] = useState("All");
  const filters = useAutoData("/api/dashboard/digital-services/filters");
  const regionOptions = ["All", ...(filters.data?.regions || [])];
  const pairs = filters.data?.pairs || [];
  const branches = [
    "All",
    ...new Set(
      pairs
        .filter((p) => region === "All" || p.REGION_NAME === region)
        .map((p) => p.BRANCH_NAME)
        .filter(Boolean),
    ),
  ].sort((a, b) => (a === "All" ? -1 : b === "All" ? 1 : a.localeCompare(b)));
  const serviceOptions =
    category === "All"
      ? SERVICE_OPTIONS
      : ["All", ...(CATEGORY_KEYS_UI[category] || [])];
  const query = new URLSearchParams({
    from,
    to,
    region,
    branch,
    category,
    service,
  });
  const { data, loading, error } = useAutoData(
    `/api/dashboard/digital-services?${query.toString()}`,
    [from, to, region, branch, category, service],
  );
  const metrics = data?.metrics || [],
    trend = data?.trend || [];
  const kpis = metrics
    .filter((x) => x.widget_type === "KPI")
    .sort((a, b) => a.display_order - b.display_order);
  const digital = metrics
    .filter((x) => x.widget_type === "DIGITAL_ENQUIRY")
    .sort((a, b) => b.metric_value - a.metric_value);
  const services = metrics
    .filter((x) => x.widget_type === "SERVICE_REQUEST")
    .sort((a, b) => b.metric_value - a.metric_value);
  const products = metrics
    .filter((x) => x.widget_type === "PRODUCT_MIX")
    .sort((a, b) => b.metric_value - a.metric_value);
  const selectedMetric =
    service !== "All" ? metrics.find((m) => m.metric_name === service) : null;
  const categoryMetricLabel = ({
    "Account Opened": "Account Opened",
    "CKYC": "CKYC Accounts",
    "Re-KYC": "Re-KYC",
    "Account Activation": "Account Activation",
    "PMJJBY": "PMJJBY",
    "PMSBY": "PMSBY",
  })[category];
  const categoryMetric = categoryMetricLabel
    ? metrics.find((m) => m.metric_name === categoryMetricLabel)
    : null;
  const tabMode = category === "TAB Device";
  return (
    <div className="page-content">
      <div className="digital-filter-panel">
        <div className="filter-grid two">
          <label>
            From Date
            <input
              type="date"
              value={from}
              max={today}
              min={`${new Date().getFullYear() - 10}-01-01`}
              onClick={openDatePicker}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            To Date
            <input
              type="date"
              value={to}
              max={today}
              min={`${new Date().getFullYear() - 10}-01-01`}
              onClick={openDatePicker}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
        </div>
        <div className="filter-grid four">
          <label>
            Region Name
            <select
              value={region}
              onChange={(e) => {
                setRegion(e.target.value);
                setBranch("All");
              }}
            >
              {regionOptions.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Branch Name
            <select value={branch} onChange={(e) => setBranch(e.target.value)}>
              {branches.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Category
            <select
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setService("All");
              }}
            >
              {CATEGORIES_UI.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Service / Metric
            <select
              value={service}
              onChange={(e) => setService(e.target.value)}
            >
              {serviceOptions.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {filters.error && <ErrorMessage>{filters.error}</ErrorMessage>}
      {from > to ? (
        <NoDataMessage>To Date cannot be earlier than From Date.</NoDataMessage>
      ) : (
        <Notice loading={loading} error={error} empty={!data}>
          {tabMode ? (
            <TabDevice data={data} byBranch />
          ) : selectedMetric ? (
            <>
              <h2 className="section-title">{selectedMetric.metric_name}</h2>
              <div className="kpi-grid one">
                <Kpi
                  label={selectedMetric.metric_name}
                  value={selectedMetric.metric_value}
                  icon={<Activity />}
                />
              </div>
              <div className="chart-grid one">
                <ChartCard
                  title="Monthly Trend"
                >
                  <MonthlyTrend data={trend} />
                </ChartCard>
              </div>
              <ServiceLeaders data={data?.serviceLeaders} />
            </>
          ) : category !== "All" ? (
            <>
              <h2 className="section-title">{category}</h2>
              {categoryMetric && (
                <div className="kpi-grid one">
                  <Kpi label={categoryMetric.metric_name} value={categoryMetric.metric_value} icon={<Activity />} />
                </div>
              )}
              {category === "Digital Enquiry" && (
                <div className="chart-grid one">
                  <ChartCard title="Digital Enquiries">
                    <SimpleBar
                      data={digital.map((x) => ({
                        name: x.metric_name,
                        value: x.metric_value,
                      }))}
                      xAxisLabel="Transactions"
                      yAxisLabel=""
                      tooltipNameField="metric_name"
                      tooltipValueField="metric_value"
                    />
                  </ChartCard>
                </div>
              )}
              {category === "Service Request" && (
                <div className="chart-grid one">
                  <ChartCard title="Service Requests">
                    <SimpleBar
                      data={services.map((x) => ({
                        name: x.metric_name,
                        value: x.metric_value,
                      }))}
                      xAxisLabel="Transactions"
                      yAxisLabel=""
                      tooltipNameField="metric_name"
                      tooltipValueField="metric_value"
                    />
                  </ChartCard>
                </div>
              )}
              {category === "Specialized / Investment Products" && (
                <ProductGrid products={products} />
              )}
              <div className="chart-grid one">
                <ChartCard title="Monthly Trend">
                  <MonthlyTrend data={trend} />
                </ChartCard>
              </div>
            </>
          ) : (
            <>
              <div className="kpi-grid six">
                {KPI_LABELS.map((label, i) => {
                  const found = kpis.find((k) => k.metric_name === label);
                  return (
                    <Kpi
                      key={label}
                      label={label}
                      value={found?.metric_value || 0}
                      icon={<Activity />}
                    />
                  );
                })}
              </div>
              <div className="chart-grid digital-layout">
                <ChartCard title="Digital Enquiries">
                  <SimpleBar
                    data={digital.map((x) => ({
                      name: x.metric_name,
                      value: x.metric_value,
                    }))}
                    xAxisLabel="Transactions"
                    yAxisLabel=""
                    tooltipNameField="metric_name"
                    tooltipValueField="metric_value"
                  />
                </ChartCard>
                <ChartCard title="Service Requests">
                  <SimpleBar
                    data={services.map((x) => ({
                      name: x.metric_name,
                      value: x.metric_value,
                    }))}
                    xAxisLabel="Transactions"
                    yAxisLabel=""
                    tooltipNameField="metric_name"
                    tooltipValueField="metric_value"
                  />
                </ChartCard>
                <ChartCard title="Monthly Trend (All Major Services)">
                  <MonthlyTrend data={trend} />
                </ChartCard>
              </div>
              <h2 className="section-title">
                Specialized / Investment Products
              </h2>
              <ProductGrid products={products} />
              <TabDevice data={data} />
            </>
          )}
        </Notice>
      )}
      <div className="footnote">
        All data is aggregated and as per available records in ClickHouse.
        Lifetime metrics (SCSS, Insta Digital Deposit etc.) are shown as total
        till date.
      </div>
    </div>
  );
}
const CATEGORIES_UI = [
  "All",
  "Digital Enquiry",
  "Service Request",
  "Specialized / Investment Products",
  "Account Opened",
  "CKYC",
  "Re-KYC",
  "Account Activation",
  "PMJJBY",
  "PMSBY",
  "TAB Device",
];
const CATEGORY_KEYS_UI = {
  "Digital Enquiry": [
    "Balance Inquiry",
    "Cheque Inquiry",
    "Account Statement",
    "Lead Registration",
    "CA - Individual",
    "CA - Proprietor",
  ],
  "Service Request": [
    "Cheque Book",
    "Green PIN",
    "Standing Instruction",
    "Block Debit Card",
    "Stop Cheque",
    "SMS Alert",
    "Insta Savings Re-KYC",
    "Aadhaar Seeding",
    "NetBanking Activation",
    "Account Closure",
    "Debit Card Issuance",
  ],
  "Specialized / Investment Products": [
    "2-in-1 Demat",
    "3-in-1 Demat",
    "2-in-1 Trading",
    "3-in-1 Trading",
    "APY",
    "SCSS",
    "PPF",
    "Insta Account",
    "Insta Digital Deposit",
    "15G/H Form",
    "Nomination",
    "Life Certificate",
    "Deposit Opening",
    "Campaign - SB",
  ],
  "Account Opened": ["Account Opened"],
  CKYC: ["CKYC Accounts"],
  "Re-KYC": ["Re-KYC"],
  "Account Activation": ["Account Activation"],
  PMJJBY: ["PMJJBY"],
  PMSBY: ["PMSBY"],
};
const KPI_LABELS = [
  "Account Opened",
  "CKYC Accounts",
  "Re-KYC",
  "Account Activation",
  "PMSBY",
  "PMJJBY",
];
const SERVICE_OPTIONS = [
  "All",
  ...Object.values(CATEGORY_KEYS_UI)
    .flat()
    .filter((v, i, a) => a.indexOf(v) === i)
    .sort(),
];
function MonthlyTrend({ data }) {
  if (!hasMeaningfulData(data, "metric_value")) {
    return <NoDataMessage compact>No monthly records available for this period.</NoDataMessage>;
  }
  return (
    <ResponsiveContainer>
      <AreaChart data={data}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis
          dataKey="metric_date"
          tickFormatter={(v) => String(v).slice(0, 7)}
          label={{ value: "", position: "insideBottom", offset: -4 }}
        />
        <YAxis label={{ value: "Transactions", angle: -90, position: "insideLeft", offset: 4 }} />
        <Tooltip content={<ChartTooltip dateValueMode />} />
        <Area
          type="monotone"
          dataKey="metric_value"
          name="Transactions"
          stroke="#2878c8"
          fill="#2878c8"
          fillOpacity={0.13}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
function ProductGrid({ products }) {
  const display = [...(products || [])].sort((a, b) => Number(b.metric_value || 0) - Number(a.metric_value || 0));
  if (!display.length) {
    return <NoDataMessage compact>No specialized or investment product records found.</NoDataMessage>;
  }
  return (
    <div className="product-grid">
      {display.map((p, i) => (
        <div className="product-card" key={p.metric_name}>
          <div
            className="product-icon"
            style={{
              background: `${COLORS[i % COLORS.length]}20`,
              color: COLORS[i % COLORS.length],
            }}
          >
            ◈
          </div>
          <div>
            <b>{p.metric_name}</b>
            <strong>{fmt(p.metric_value)}</strong>
            <small>Transactions</small>
          </div>
        </div>
      ))}
    </div>
  );
}
function TabDevice({ data, byBranch = false }) {
  const rows = data?.deviceRegion || [],
    branchRows = data?.deviceBranch || [];
  if (!rows.length && !branchRows.length) {
    return <NoDataMessage>No TAB device utilization records found for the selected filters.</NoDataMessage>;
  }
  const rank = (items, key, asc = false) =>
    [...items]
      .sort(
        (a, b) =>
          (asc ? 1 : -1) *
          (Number(a.UTILIZATION_PCT) - Number(b.UTILIZATION_PCT)),
      )
      .slice(0, 5)
      .map((r) => ({ name: r[key], value: Number(r.UTILIZATION_PCT || 0) }));
  return (
    <>
      <h2 className="section-title">
        {byBranch ? "TAB Device Utilization by Region and Branch" : "TAB Device Utilization by Region"}
      </h2>
      <Panel title="TAB Device Utilization by Region" expandable>
        <DataTable
          rows={rows}
          columns={[
            { key: "REGION_NAME", label: "Region Name" },
            { key: "TOTAL_ALLOCATED", label: "Total TAB Devices Allocated" },
            { key: "AVG_DEVICES_USED", label: "Average Devices Used" },
            { key: "UTILIZATION_PCT", label: "Utilization %" },
          ]}
        />
      </Panel>
      <div className="chart-grid two">
        <ChartCard title="Top 5 Regions">
          <SimpleBar data={rank(rows, "REGION_NAME")} xAxisLabel="Utilization %" yAxisLabel="" tooltipNameField="REGION_NAME" tooltipValueField="UTILIZATION_PCT" />
        </ChartCard>
        <ChartCard title="Bottom 5 Regions">
          <SimpleBar data={rank(rows, "REGION_NAME", true)} xAxisLabel="Utilization %" yAxisLabel="" tooltipNameField="REGION_NAME" tooltipValueField="UTILIZATION_PCT" />
        </ChartCard>
      </div>
      {byBranch && branchRows.length > 0 && (
        <>
          <Panel title="TAB Device Utilization by Branch" expandable>
            <DataTable
              rows={branchRows}
              columns={[
                { key: "REGION_NAME", label: "Region Name" },
                { key: "BRANCH_NAME", label: "Branch Name" },
                { key: "TOTAL_ALLOCATED", label: "Total Allocated" },
                { key: "AVG_DEVICES_USED", label: "Average Used" },
                { key: "UTILIZATION_PCT", label: "Utilization %" },
              ]}
            />
          </Panel>
          <div className="chart-grid two">
            <ChartCard title="Top 5 Branches">
              <SimpleBar data={rank(branchRows, "BRANCH_NAME")} xAxisLabel="Utilization %" yAxisLabel="" tooltipNameField="BRANCH_NAME" tooltipValueField="UTILIZATION_PCT" />
            </ChartCard>
            <ChartCard title="Bottom 5 Branches">
              <SimpleBar data={rank(branchRows, "BRANCH_NAME", true)} xAxisLabel="Utilization %" yAxisLabel="" tooltipNameField="BRANCH_NAME" tooltipValueField="UTILIZATION_PCT" />
            </ChartCard>
          </div>
        </>
      )}
    </>
  );
}
function ServiceLeaders({ data }) {
  const regions = data?.regions || [];
  const branches = data?.branches || [];
  const rank = (items) => items
    .map((item) => ({ name: item.name, value: Number(item.metric_value || 0) }))
    .filter((item) => Number.isFinite(item.value))
    .sort((a, b) => b.value - a.value);
  const regionRank = rank(regions);
  const branchRank = rank(branches);
  return (
    <>
      <div className="chart-grid two">
        <ChartCard title="Top 5 Regions">
          <SimpleBar data={regionRank.slice(0, 5).reverse()} xAxisLabel="Transactions" yAxisLabel="" tooltipNameField="metric_name" tooltipValueField="metric_value" />
        </ChartCard>
        <ChartCard title="Bottom 5 Regions">
          <SimpleBar data={regionRank.slice(-5)} color="#e47755" xAxisLabel="Transactions" yAxisLabel="" tooltipNameField="metric_name" tooltipValueField="metric_value" />
        </ChartCard>
      </div>
      <div className="chart-grid two">
        <ChartCard title="Top 5 Branches">
          <SimpleBar data={branchRank.slice(0, 5).reverse()} xAxisLabel="Transactions" yAxisLabel="" tooltipNameField="metric_name" tooltipValueField="metric_value" />
        </ChartCard>
        <ChartCard title="Bottom 5 Branches">
          <SimpleBar data={branchRank.slice(-5)} color="#e47755" xAxisLabel="Transactions" yAxisLabel="" tooltipNameField="metric_name" tooltipValueField="metric_value" />
        </ChartCard>
      </div>
    </>
  );
}
