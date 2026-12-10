use serde_json::{Value, json};

use super::{Db, Statement};

const TABLE: &str = "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL) STRICT";

fn insert(id: i64, body: &str) -> Statement {
    Statement {
        sql: "INSERT INTO notes (id, body) VALUES (?, ?)".to_owned(),
        params: vec![json!(id), json!(body)],
    }
}

fn open() -> Db {
    Db::memory().expect("an in-memory database opens")
}

#[test]
fn reads_back_what_a_batch_wrote_with_string_number_and_null_values() {
    let db = open();
    db.run(TABLE, &[]).expect("table");
    db.batch(&[insert(1, "one"), insert(2, "two")])
        .expect("batch");
    let rows = db
        .all(
            "SELECT id, body, NULL AS none, 1.5 AS half FROM notes ORDER BY id",
            &[],
        )
        .expect("rows");
    assert_eq!(
        Value::Array(rows.into_iter().map(Value::Object).collect()),
        json!([
            {"id": 1, "body": "one", "none": null, "half": 1.5},
            {"id": 2, "body": "two", "none": null, "half": 1.5}
        ])
    );
}

#[test]
fn commits_nothing_of_a_batch_whose_later_statement_fails() {
    let db = open();
    db.run(TABLE, &[]).expect("table");
    let missing = Statement {
        sql: "INSERT INTO missing (id) VALUES (1)".to_owned(),
        params: vec![],
    };
    assert!(db.batch(&[insert(1, "one"), missing]).is_err());
    assert!(db.batch(&[insert(2, "two"), insert(2, "again")]).is_err());
    assert!(
        db.all("SELECT id FROM notes", &[])
            .expect("rows")
            .is_empty()
    );
}

#[test]
fn keeps_one_connection_so_a_setting_made_once_holds_for_later_calls() {
    let db = open();
    db.all("PRAGMA secure_delete = ON", &[]).expect("pragma");
    db.run(TABLE, &[]).expect("table");
    db.batch(&[insert(1, "one")]).expect("batch");
    let rows = db.all("PRAGMA secure_delete", &[]).expect("rows");
    assert_eq!(rows[0].get("secure_delete"), Some(&json!(1)));
}

#[test]
fn runs_json_functions_and_strict_tables_from_the_bundled_sqlite() {
    let db = open();
    let rows = db
        .all(
            "SELECT json_extract(?, '$.area') AS area",
            &[json!(r#"{"area":"10-19"}"#)],
        )
        .expect("json1");
    assert_eq!(rows[0].get("area"), Some(&json!("10-19")));
    db.run(TABLE, &[]).expect("table");
    assert!(
        db.run("INSERT INTO notes (id, body) VALUES ('x', 1)", &[])
            .is_err()
    );
}

#[test]
fn refuses_parameters_that_are_not_strings_numbers_or_null() {
    let db = open();
    for bad in [json!(true), json!([1]), json!({"a": 1})] {
        assert!(
            db.all("SELECT ? AS v", std::slice::from_ref(&bad)).is_err(),
            "{bad}"
        );
    }
}

#[test]
fn refuses_more_than_one_statement_in_a_call() {
    let db = open();
    assert!(db.run("SELECT 1; SELECT 2", &[]).is_err());
}

#[test]
fn refuses_to_hand_back_a_blob() {
    let db = open();
    assert!(db.all("SELECT x'00' AS raw", &[]).is_err());
}

#[test]
fn opens_a_file_that_keeps_its_rows_across_a_reopen() {
    let folder = std::env::temp_dir().join(format!("uw-desktop-sql-{}", std::process::id()));
    let path = folder.join("replica.sqlite3");
    {
        let db = Db::open(&path).expect("file opens");
        db.run(TABLE, &[]).expect("table");
        db.batch(&[insert(7, "kept")]).expect("batch");
    }
    let db = Db::open(&path).expect("file reopens");
    let rows = db.all("SELECT body FROM notes", &[]).expect("rows");
    assert_eq!(rows[0].get("body"), Some(&json!("kept")));
    std::fs::remove_dir_all(folder).expect("clean up");
}

#[test]
fn refuses_to_attach_or_vacuum_into_another_file() {
    let folder = std::env::temp_dir().join(format!("uw-desktop-attach-{}", std::process::id()));
    std::fs::create_dir_all(&folder).expect("folder");
    let planted = folder.join("planted.db");
    let copy = folder.join("copy.db");
    let db = open();
    db.run(TABLE, &[]).expect("table");
    let planted_text = json!(planted.to_string_lossy());
    let copy_text = json!(copy.to_string_lossy());
    assert!(
        db.run(
            "ATTACH DATABASE ? AS x",
            std::slice::from_ref(&planted_text)
        )
        .is_err()
    );
    let attach = Statement {
        sql: "ATTACH DATABASE ? AS x".to_owned(),
        params: vec![planted_text],
    };
    assert!(db.batch(&[attach]).is_err());
    assert!(db.all("VACUUM INTO ?", &[copy_text]).is_err());
    assert!(!planted.exists() && !copy.exists());
    std::fs::remove_dir_all(folder).expect("clean up");
}

#[test]
fn keeps_the_attach_refusal_on_a_file_database() {
    let folder =
        std::env::temp_dir().join(format!("uw-desktop-attach-file-{}", std::process::id()));
    let db = Db::open(&folder.join("replica.sqlite3")).expect("file opens");
    let planted = json!(folder.join("planted.db").to_string_lossy());
    assert!(db.run("ATTACH DATABASE ? AS x", &[planted]).is_err());
    assert!(!folder.join("planted.db").exists());
    std::fs::remove_dir_all(folder).expect("clean up");
}
