import fs from "node:fs";
import path from "node:path";
import winston from "winston";

export function createApplicationLogger() {
  const logDirectory = process.env.LOG_DIR || "logs";
  const logFile = process.env.LOG_FILE || "application.log";
  const logPath = path.resolve(logDirectory, logFile);
  const format = winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json(),
  );
  const transports = [new winston.transports.Console({ format })];

  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    const fileTransport = new winston.transports.File({
      filename: logPath,
      maxsize: 5_000_000,
      maxFiles: 6,
      format,
    });
    fileTransport.on("error", (error) => {
      process.stderr.write(`Application file logging failed: ${error.message}\n`);
    });
    transports.unshift(fileTransport);
  } catch (error) {
    process.stderr.write(`Could not initialize application file logging: ${error.message}\n`);
  }

  return winston.createLogger({
    level: process.env.LOG_LEVEL || "info",
    defaultMeta: { service: "iob-dashboard-api" },
    transports,
    exitOnError: false,
  });
}
