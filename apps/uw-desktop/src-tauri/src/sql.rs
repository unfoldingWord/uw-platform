use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use rusqlite::limits::Limit;
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{Connection, Row, params_from_iter};
use serde::Deserialize;
use serde_json::{Map, Number, Value};

pub type SqlRow = Map<String, Value>;

#[derive(Clone, Debug, Deserialize)]
pub struct Statement {
    pub sql: String,
    pub params: Vec<Value>,
}

pub struct Db {
    connection: Mutex<Connection>,
}

fn failed(error: impl std::fmt::Display) -> String {
    format!("sql: {error}")
}

fn bind(value: &Value) -> Result<SqlValue, String> {
    match value {
        Value::Null => Ok(SqlValue::Null),
        Value::String(text) => Ok(SqlValue::Text(text.clone())),
        Value::Number(number) => number
            .as_i64()
            .map(SqlValue::Integer)
            .or_else(|| number.as_f64().map(SqlValue::Real))
            .ok_or_else(|| failed("number out of range")),
        Value::Bool(_) | Value::Array(_) | Value::Object(_) => {
            Err(failed("parameters are strings, numbers or null"))
        }
    }
}

fn bound(params: &[Value]) -> Result<Vec<SqlValue>, String> {
    params.iter().map(bind).collect()
}

fn cell(value: ValueRef<'_>) -> Result<Value, String> {
    match value {
        ValueRef::Null => Ok(Value::Null),
        ValueRef::Integer(number) => Ok(Value::from(number)),
        ValueRef::Real(number) => Number::from_f64(number)
            .map(Value::Number)
            .ok_or_else(|| failed("a number that is not finite")),
        ValueRef::Text(bytes) => Ok(Value::String(String::from_utf8_lossy(bytes).into_owned())),
        ValueRef::Blob(_) => Err(failed("blob columns are not read")),
    }
}

fn row_of(row: &Row<'_>, names: &[String]) -> Result<SqlRow, String> {
    let mut object = Map::new();
    for (index, name) in names.iter().enumerate() {
        let value = row.get_ref(index).map_err(failed)?;
        object.insert(name.clone(), cell(value)?);
    }
    Ok(object)
}

fn query(connection: &Connection, sql: &str, params: &[Value]) -> Result<Vec<SqlRow>, String> {
    let mut statement = connection.prepare(sql).map_err(failed)?;
    let names: Vec<String> = statement.column_names().map(str::to_owned).collect();
    let mut rows = statement
        .query(params_from_iter(bound(params)?))
        .map_err(failed)?;
    let mut found = Vec::new();
    while let Some(row) = rows.next().map_err(failed)? {
        found.push(row_of(row, &names)?);
    }
    Ok(found)
}

impl Db {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder).map_err(failed)?;
        }
        Self::wrap(Connection::open(path).map_err(failed)?)
    }

    #[cfg(test)]
    pub fn memory() -> Result<Self, String> {
        Self::wrap(Connection::open_in_memory().map_err(failed)?)
    }

    fn wrap(connection: Connection) -> Result<Self, String> {
        connection
            .set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0)
            .map_err(failed)?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    fn lock(&self) -> Result<MutexGuard<'_, Connection>, String> {
        self.connection
            .lock()
            .map_err(|_| failed("the database lock is poisoned"))
    }

    pub fn run(&self, sql: &str, params: &[Value]) -> Result<(), String> {
        query(&*self.lock()?, sql, params).map(|_| ())
    }

    pub fn all(&self, sql: &str, params: &[Value]) -> Result<Vec<SqlRow>, String> {
        query(&*self.lock()?, sql, params)
    }

    pub fn batch(&self, statements: &[Statement]) -> Result<(), String> {
        let mut connection = self.lock()?;
        let transaction = connection.transaction().map_err(failed)?;
        for statement in statements {
            query(&transaction, &statement.sql, &statement.params)?;
        }
        transaction.commit().map_err(failed)
    }
}

#[cfg(test)]
#[path = "sql_tests.rs"]
mod tests;
