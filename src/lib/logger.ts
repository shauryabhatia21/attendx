export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogContext {
  [key: string]: unknown;
}

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  service: 'attendx';
  event: string;
  context?: LogContext;
}

function serializeError(value: unknown): unknown {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
    };
  }
  return value;
}

function sanitizeContext(context?: LogContext): LogContext | undefined {
  if (!context) return undefined;
  const out: LogContext = {};
  for (const [key, val] of Object.entries(context)) {
    out[key] = serializeError(val);
  }
  return out;
}

function emit(level: LogLevel, event: string, context?: LogContext): LogEntry {
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'attendx',
    event,
    ...(context ? { context: sanitizeContext(context) } : {}),
  };

  if (level === 'error') {
    console.error(JSON.stringify(entry));
  } else if (level === 'warn') {
    console.warn(JSON.stringify(entry));
  } else if (level === 'info') {
    console.info(JSON.stringify(entry));
  } else if (import.meta.env?.DEV) {
    console.debug(JSON.stringify(entry));
  }

  return entry;
}

export const logger = {
  debug(event: string, context?: LogContext): LogEntry {
    return emit('debug', event, context);
  },
  info(event: string, context?: LogContext): LogEntry {
    return emit('info', event, context);
  },
  warn(event: string, context?: LogContext): LogEntry {
    return emit('warn', event, context);
  },
  error(event: string, context?: LogContext): LogEntry {
    return emit('error', event, context);
  },
};
