use crate::core::error::AppResult;
use crate::features::database::models::{
    AlterColumnSpec, ColumnInfo, CreateColumnSpec, DbConnectionConfig, QueryHistoryItem,
    QueryResult, RowMap,
};
use crate::features::database::{service, storage};

#[tauri::command]
pub fn db_load_connections(project_path: String) -> AppResult<Vec<DbConnectionConfig>> {
    storage::load_connections(&project_path)
}

#[tauri::command]
pub fn db_save_connections(
    project_path: String,
    connections: Vec<DbConnectionConfig>,
) -> AppResult<()> {
    storage::save_connections(&project_path, &connections)
}

#[tauri::command]
pub fn db_load_query_history(project_path: String) -> AppResult<Vec<QueryHistoryItem>> {
    storage::load_query_history(&project_path)
}

#[tauri::command]
pub fn db_save_query_history(
    project_path: String,
    history: Vec<QueryHistoryItem>,
) -> AppResult<()> {
    storage::save_query_history(&project_path, &history)
}

#[tauri::command]
pub async fn db_test_connection(connection: DbConnectionConfig) -> AppResult<String> {
    service::test_connection(&connection).await
}

#[tauri::command]
pub async fn db_list_databases(connection: DbConnectionConfig) -> AppResult<Vec<String>> {
    service::list_databases(&connection).await
}

#[tauri::command]
pub async fn db_create_database(
    connection: DbConnectionConfig,
    database: String,
) -> AppResult<String> {
    service::create_database(&connection, &database).await
}

#[tauri::command]
pub async fn db_drop_database(
    connection: DbConnectionConfig,
    database: String,
) -> AppResult<()> {
    service::drop_database(&connection, &database).await
}

#[tauri::command]
pub async fn db_list_schemas(
    connection: DbConnectionConfig,
    database: String,
) -> AppResult<Vec<String>> {
    service::list_schemas(&connection, &database).await
}

#[tauri::command]
pub async fn db_list_tables(
    connection: DbConnectionConfig,
    database: String,
    schema: Option<String>,
) -> AppResult<Vec<String>> {
    service::list_tables(&connection, &database, schema.as_deref()).await
}

#[tauri::command]
pub async fn db_get_table_structure(
    connection: DbConnectionConfig,
    database: String,
    schema: Option<String>,
    table: String,
) -> AppResult<Vec<ColumnInfo>> {
    service::get_table_structure(&connection, &database, schema.as_deref(), &table).await
}

#[tauri::command]
pub async fn db_get_table_data(
    connection: DbConnectionConfig,
    database: String,
    schema: Option<String>,
    table: String,
    limit: u32,
    offset: u32,
) -> AppResult<QueryResult> {
    service::get_table_data(
        &connection,
        &database,
        schema.as_deref(),
        &table,
        limit,
        offset,
    )
    .await
}

#[tauri::command]
pub async fn db_insert_row(
    connection: DbConnectionConfig,
    database: String,
    schema: Option<String>,
    table: String,
    values: RowMap,
) -> AppResult<u64> {
    service::insert_row(&connection, &database, schema.as_deref(), &table, values).await
}

#[tauri::command]
pub async fn db_update_row(
    connection: DbConnectionConfig,
    database: String,
    schema: Option<String>,
    table: String,
    where_match: RowMap,
    values: RowMap,
) -> AppResult<u64> {
    service::update_row(
        &connection,
        &database,
        schema.as_deref(),
        &table,
        where_match,
        values,
    )
    .await
}

#[tauri::command]
pub async fn db_delete_row(
    connection: DbConnectionConfig,
    database: String,
    schema: Option<String>,
    table: String,
    where_match: RowMap,
) -> AppResult<u64> {
    service::delete_row(&connection, &database, schema.as_deref(), &table, where_match).await
}

#[tauri::command]
pub async fn db_create_table(
    connection: DbConnectionConfig,
    database: String,
    schema: Option<String>,
    table: String,
    columns: Vec<CreateColumnSpec>,
) -> AppResult<String> {
    service::create_table(&connection, &database, schema.as_deref(), &table, columns).await
}

#[tauri::command]
pub async fn db_alter_table(
    connection: DbConnectionConfig,
    database: String,
    schema: Option<String>,
    old_table: String,
    new_table: String,
    columns: Vec<AlterColumnSpec>,
) -> AppResult<String> {
    service::alter_table(
        &connection,
        &database,
        schema.as_deref(),
        &old_table,
        &new_table,
        columns,
    )
    .await
}

#[tauri::command]
pub async fn db_drop_table(
    connection: DbConnectionConfig,
    database: String,
    schema: Option<String>,
    table: String,
) -> AppResult<()> {
    service::drop_table(&connection, &database, schema.as_deref(), &table).await
}

#[tauri::command]
pub async fn db_execute_query(
    connection: DbConnectionConfig,
    database: String,
    schema: Option<String>,
    sql: String,
    max_rows: u32,
) -> AppResult<QueryResult> {
    service::execute_query(&connection, &database, schema.as_deref(), &sql, max_rows).await
}
