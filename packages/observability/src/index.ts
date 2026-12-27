const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export type LogLevel = keyof typeof LEVELS;

type LogMethod = (message: string, meta?: Record<string, unknown>) => void;

export interface Logger {
  debug: LogMethod;
  info: LogMethod;
  warn: LogMethod;
  error: LogMethod;
}

export interface LoggerOptions {
  /** Lowest level to output. Unknown values fall back to "info". */
  level?: string;
  /** Receives each finished line. Defaults to stdout, or stderr for errors. */
  write?: (line: string, level: LogLevel) => void;
}

const SENSITIVE_KEY =
  /password|cookie|authorization|secret|session_?token|api_?key/i;

function isLogLevel(value: string | undefined): value is LogLevel {
  return value !== undefined && Object.hasOwn(LEVELS, value);
}

function replacer(key: string, value: unknown): unknown {
  if (SENSITIVE_KEY.test(key)) return "[redacted]";
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Error) {
    // Only known-safe fields: database errors also carry row values in `detail`
    return {
      name: value.name,
      message: value.message,
      code: (value as { code?: unknown }).code,
      stack: value.stack,
      cause: value.cause,
    };
  }
  return value;
}

function defaultWrite(line: string, level: LogLevel): void {
  const stream = level === "error" ? process.stderr : process.stdout;
  stream.write(line + "\n");
}

/** Creates a logger that writes one JSON object per line. */
export function createLogger(options: LoggerOptions = {}): Logger {
  const minLevel = LEVELS[isLogLevel(options.level) ? options.level : "info"];
  const write = options.write ?? defaultWrite;

  function log(level: LogLevel): LogMethod {
    return (message, meta) => {
      if (LEVELS[level] < minLevel) return;
      const base = { time: new Date().toISOString(), level, message };
      let line: string;
      try {
        // First for readability, last so metadata cannot overwrite it
        line = JSON.stringify({ ...base, ...meta, ...base }, replacer);
      } catch {
        // For example circular metadata: logging must never throw
        line = JSON.stringify({ ...base, meta: "[unserializable]" });
      }
      write(line, level);
    };
  }

  return {
    debug: log("debug"),
    info: log("info"),
    warn: log("warn"),
    error: log("error"),
  };
}
