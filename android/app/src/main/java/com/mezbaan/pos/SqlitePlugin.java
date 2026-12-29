package com.mezbaan.pos;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteStatement;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Minimal SQLite bridge on Android's built-in SQLite (no extra libraries).
 *
 * open({ name })                      opens/creates the database in the app's private folder
 * execute({ batches: [{ sql, rows }] }) runs everything in ONE transaction; any error rolls it all back
 * query({ sql, params })              runs a SELECT; params are bound as text
 */
@CapacitorPlugin(name = "MezbaanSqlite")
public class SqlitePlugin extends Plugin {

    private SQLiteDatabase db;
    private String dbName;
    private final Object lock = new Object();

    @PluginMethod
    public void open(PluginCall call) {
        String name = call.getString("name", "mezbaan.db");
        if (name == null || !name.matches("[A-Za-z0-9_.-]+")) {
            call.reject("Invalid database name");
            return;
        }
        try {
            synchronized (lock) {
                if (db != null && db.isOpen() && name.equals(dbName)) {
                    call.resolve();
                    return;
                }
                if (db != null && db.isOpen()) {
                    db.close();
                }
                File file = getContext().getDatabasePath(name);
                File parent = file.getParentFile();
                if (parent != null && !parent.exists()) {
                    parent.mkdirs();
                }
                db = SQLiteDatabase.openOrCreateDatabase(file, null);
                db.enableWriteAheadLogging();
                dbName = name;
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("open failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void execute(PluginCall call) {
        JSArray batches = call.getArray("batches");
        if (batches == null) {
            call.reject("batches is required");
            return;
        }
        int statements = 0;
        synchronized (lock) {
            if (db == null || !db.isOpen()) {
                call.reject("Database is not open");
                return;
            }
            db.beginTransaction();
            try {
                for (int i = 0; i < batches.length(); i++) {
                    JSONObject batch = batches.getJSONObject(i);
                    String sql = batch.getString("sql");
                    JSONArray rows = batch.optJSONArray("rows");
                    SQLiteStatement st = db.compileStatement(sql);
                    try {
                        if (rows == null) {
                            st.execute();
                            statements++;
                        } else {
                            for (int r = 0; r < rows.length(); r++) {
                                st.clearBindings();
                                bindAll(st, rows.getJSONArray(r));
                                st.execute();
                                statements++;
                            }
                        }
                    } finally {
                        st.close();
                    }
                }
                db.setTransactionSuccessful();
            } catch (Exception e) {
                // endTransaction() below rolls back because setTransactionSuccessful() was not reached.
                db.endTransaction();
                call.reject("execute failed, nothing was saved: " + e.getMessage());
                return;
            }
            db.endTransaction();
        }
        JSObject ret = new JSObject();
        ret.put("statements", Integer.valueOf(statements));
        call.resolve(ret);
    }

    @PluginMethod
    public void query(PluginCall call) {
        String sql = call.getString("sql");
        if (sql == null) {
            call.reject("sql is required");
            return;
        }
        JSArray params = call.getArray("params", new JSArray());
        Cursor c = null;
        try {
            String[] args = new String[params.length()];
            for (int i = 0; i < params.length(); i++) {
                if (params.isNull(i)) {
                    call.reject("query params must not be null");
                    return;
                }
                args[i] = String.valueOf(params.get(i));
            }
            JSArray out = new JSArray();
            synchronized (lock) {
                if (db == null || !db.isOpen()) {
                    call.reject("Database is not open");
                    return;
                }
                c = db.rawQuery(sql, args);
                String[] names = c.getColumnNames();
                while (c.moveToNext()) {
                    JSObject row = new JSObject();
                    for (int i = 0; i < names.length; i++) {
                        switch (c.getType(i)) {
                            case Cursor.FIELD_TYPE_INTEGER:
                                row.put(names[i], c.getLong(i));
                                break;
                            case Cursor.FIELD_TYPE_FLOAT:
                                row.put(names[i], c.getDouble(i));
                                break;
                            case Cursor.FIELD_TYPE_STRING:
                                row.put(names[i], c.getString(i));
                                break;
                            default:
                                row.put(names[i], JSONObject.NULL);
                        }
                    }
                    out.put(row);
                }
            }
            JSObject ret = new JSObject();
            ret.put("rows", out);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("query failed: " + e.getMessage());
        } finally {
            if (c != null) {
                c.close();
            }
        }
    }

    private static void bindAll(SQLiteStatement st, JSONArray params) throws JSONException {
        for (int p = 0; p < params.length(); p++) {
            int idx = p + 1;
            if (params.isNull(p)) {
                st.bindNull(idx);
                continue;
            }
            Object v = params.get(p);
            if (v instanceof Boolean) {
                st.bindLong(idx, ((Boolean) v) ? 1 : 0);
            } else if (v instanceof Integer || v instanceof Long || v instanceof Short || v instanceof Byte) {
                st.bindLong(idx, ((Number) v).longValue());
            } else if (v instanceof Number) {
                st.bindDouble(idx, ((Number) v).doubleValue());
            } else {
                st.bindString(idx, v.toString());
            }
        }
    }
}
