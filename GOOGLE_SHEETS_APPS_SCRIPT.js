const SPREADSHEET_ID = "18EcbrQRrJkgIlpvHPzEhrs0NlU9Tqi8EXZ64mXN5pcc";

const SHEET_NAMES = {
  salesData: "Sales",
  inventory: "Inventory",
  employees: "Employees",
  dailyRecords: "WorkDays",
  settings: "Settings",
};

const HEADERS = {
  salesData: ["id", "timestamp", "table", "total", "cash", "transfer", "grab"],
  inventory: ["id", "name", "category", "stock", "unit"],
  employees: ["id", "name", "role", "baseWage", "bankAcc", "bankName"],
  dailyRecords: ["date", "employeeId", "status", "late", "advance", "meal", "checkIn", "checkOut"],
  settings: ["key", "value"],
};

function doGet(e) {
  const params = e && e.parameter ? e.parameter : {};
  const action = params.action || "read";
  const callback = params.callback;
  let payload;
  if (action === "read") {
    payload = { ok: true, spreadsheet: getSpreadsheetInfo_(), data: readSnapshot_() };
  } else if (action === "ping") {
    payload = { ok: true, spreadsheet: getSpreadsheetInfo_(), checkedAt: new Date().toISOString() };
  } else {
    payload = { ok: false, error: "Unknown action" };
  }

  if (callback) {
    return ContentService.createTextOutput(`${callback}(${JSON.stringify(payload)});`).setMimeType(
      ContentService.MimeType.JAVASCRIPT,
    );
  }
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return json_({
        ok: false,
        error: "doPost must be called by the MKM.POS app or an HTTP POST request, not by the Apps Script Run button.",
      });
    }
    const payload = JSON.parse(e.postData.contents || "{}");
    writeSnapshot_(payload);
    return json_({ ok: true, spreadsheet: getSpreadsheetInfo_(), syncedAt: new Date().toISOString() });
  } catch (error) {
    return json_({ ok: false, error: String(error) });
  }
}

function runManualCheck() {
  const snapshot = readSnapshot_();
  Logger.log(JSON.stringify({ ok: true, spreadsheet: getSpreadsheetInfo_(), salesCount: snapshot.salesData.length }));
  return snapshot;
}

function writeSnapshot_(payload) {
  writeRows_("salesData", payload.salesData || []);
  writeRows_("inventory", payload.inventory || []);
  writeRows_("employees", payload.employees || []);
  writeDailyRecords_(payload.dailyRecords || {});
  writeSettings_(payload.settings || {}, payload.syncedAt);
}

function readSnapshot_() {
  return {
    salesData: readRows_("salesData").map((row) => ({
      id: row.id,
      timestamp: row.timestamp,
      table: row.table,
      total: number_(row.total),
      cash: number_(row.cash),
      transfer: number_(row.transfer),
      grab: number_(row.grab),
    })),
    inventory: readRows_("inventory").map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      stock: number_(row.stock),
      unit: row.unit,
    })),
    employees: readRows_("employees").map((row) => ({
      id: row.id,
      name: row.name,
      role: row.role,
      baseWage: number_(row.baseWage),
      bankAcc: row.bankAcc,
      bankName: row.bankName,
    })),
    dailyRecords: readDailyRecords_(),
    settings: readSettings_(),
  };
}

function writeRows_(type, rows) {
  const sheet = getSheet_(type);
  const headers = HEADERS[type];
  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  if (!rows.length) return;
  const values = rows.map((row) => headers.map((key) => row[key] == null ? "" : row[key]));
  sheet.getRange(2, 1, values.length, headers.length).setValues(values);
}

function readRows_(type) {
  const sheet = getSheet_(type);
  const values = sheet.getDataRange().getValues();
  const headers = values.shift() || HEADERS[type];
  return values
    .filter((row) => row.some((cell) => cell !== ""))
    .map((row) =>
      headers.reduce((acc, key, index) => {
        acc[key] = row[index];
        return acc;
      }, {}),
    );
}

function writeDailyRecords_(records) {
  const rows = [];
  Object.entries(records).forEach(([date, employees]) => {
    Object.entries(employees || {}).forEach(([employeeId, record]) => {
      rows.push({
        date,
        employeeId,
        status: record.status,
        late: record.late,
        advance: record.advance,
        meal: record.meal,
        checkIn: record.checkIn || record.time || "",
        checkOut: record.checkOut || "",
      });
    });
  });
  writeRows_("dailyRecords", rows);
}

function readDailyRecords_() {
  return readRows_("dailyRecords").reduce((acc, row) => {
    const dateStr = formatDate_(row.date);
    if (!dateStr || !row.employeeId) return acc;
    if (!acc[dateStr]) acc[dateStr] = {};
    acc[dateStr][row.employeeId] = {
      status: row.status || "present",
      late: number_(row.late),
      advance: number_(row.advance),
      meal: number_(row.meal),
      checkIn: row.checkIn || "",
      checkOut: row.checkOut || "",
    };
    return acc;
  }, {});
}

function formatDate_(date) {
  if (!date) return "";
  if (date instanceof Date) {
    const year = date.getFullYear();
    const month = ("0" + (date.getMonth() + 1)).slice(-2);
    const day = ("0" + date.getDate()).slice(-2);
    return year + "-" + month + "-" + day;
  }
  const str = String(date);
  if (str.includes("T")) return str.split("T")[0];
  // Handle "Sat May 16 2026..." format if it was already converted to string
  if (str.length > 15 && str.includes(" ")) {
    const d = new Date(str);
    if (!isNaN(d.getTime())) return formatDate_(d);
  }
  return str;
}

function writeSettings_(settings, syncedAt) {
  const safeSettings = Object.assign({}, settings, { lastSyncedAt: syncedAt || new Date().toISOString() });
  const rows = Object.entries(safeSettings).map(([key, value]) => ({
    key,
    value: typeof value === "object" ? JSON.stringify(value) : value,
  }));
  writeRows_("settings", rows);
}

function readSettings_() {
  return readRows_("settings").reduce((acc, row) => {
    if (!row.key) return acc;
    acc[row.key] = parseValue_(row.value);
    return acc;
  }, {});
}

function getSheet_(type) {
  const ss = getSpreadsheet_();
  const name = SHEET_NAMES[type];
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  return sheet;
}

function getSpreadsheet_() {
  if (SPREADSHEET_ID) return SpreadsheetApp.openById(SPREADSHEET_ID);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error("No active spreadsheet. Open Apps Script from the target Sheet, or set SPREADSHEET_ID in the script.");
  }
  return ss;
}

function getSpreadsheetInfo_() {
  const ss = getSpreadsheet_();
  return {
    id: ss.getId(),
    name: ss.getName(),
    url: ss.getUrl(),
  };
}

function json_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function number_(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseValue_(value) {
  if (value === "true") return true;
  if (value === "false") return false;
  if (value !== "" && !Number.isNaN(Number(value))) return Number(value);
  try {
    return JSON.parse(value);
  } catch (error) {
    return value;
  }
}
