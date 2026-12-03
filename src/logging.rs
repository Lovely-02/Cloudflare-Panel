use std::{
    fmt,
    io::{self, IsTerminal, Write},
    sync::OnceLock,
};

use chrono::Local;

use crate::database::Database;

static DATABASE: OnceLock<Database> = OnceLock::new();

pub(crate) fn database() -> Option<Database> {
    DATABASE.get().cloned()
}

pub(crate) fn init(database: Database) {
    let _result = DATABASE.set(database);
}

#[derive(Clone, Copy)]
pub enum Level {
    Info,
    Warn,
    Error,
}

impl Level {
    fn label(self) -> &'static str {
        match self {
            Self::Info => "INFO",
            Self::Warn => "WARN",
            Self::Error => "ERROR",
        }
    }

    fn color(self) -> &'static str {
        match self {
            Self::Info => "\x1b[32m",
            Self::Warn => "\x1b[33m",
            Self::Error => "\x1b[31m",
        }
    }

    pub fn log(self, message: fmt::Arguments<'_>) {
        self.console(message);
        if let Some(database) = DATABASE.get() {
            let result = database.connection().execute(
                "INSERT INTO logs (timestamp, level, message) VALUES (?1, ?2, ?3)",
                (
                    chrono::Utc::now().to_rfc3339(),
                    self.label(),
                    message.to_string(),
                ),
            );
            if let Err(error) = result {
                Self::Warn.console(format_args!("无法保存应用日志: {error}"));
            }
        }
    }

    pub(crate) fn console(self, message: fmt::Arguments<'_>) {
        static COLOR: OnceLock<bool> = OnceLock::new();
        let stderr = io::stderr();
        let color =
            *COLOR.get_or_init(|| stderr.is_terminal() && std::env::var_os("NO_COLOR").is_none());
        let now = Local::now();
        let mut stderr = stderr.lock();
        let _result = if color {
            writeln!(
                stderr,
                "[{} \x1b[32m{}\x1b[0m] {}[{}]\x1b[0m {message}",
                now.format("%Y-%m-%d"),
                now.format("%H:%M:%S"),
                self.color(),
                self.label()
            )
        } else {
            writeln!(
                stderr,
                "[{}] [{}] {message}",
                now.format("%Y-%m-%d %H:%M:%S"),
                self.label()
            )
        };
    }
}
