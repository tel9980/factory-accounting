// 由 scripts/gen-field-contract.mjs 生成，不要手改。
// 手改只会被下次生成覆盖；要加「同一个概念的旧名字」请加到 aliases（生成时会保留）。
export const FIELD_CONTRACT = {
  "_note": "写接口字段契约。fields 由 scripts/gen-field-contract.mjs 从 backend/index.js 静态生成；aliases（同一概念的旧名字）是手工加的，重新生成会保留。* 表示这条接口整段收 body，不做字段校验。",
  "routes": {
    "PATCH /accounts/:id": {
      "fields": [
        "inv_default",
        "name",
        "opening",
        "rev"
      ]
    },
    "PATCH /debts/:id": {
      "fields": [
        "kind",
        "lender",
        "pay_kind",
        "principal",
        "rate",
        "remark",
        "rev",
        "start_date",
        "status",
        "term_months"
      ]
    },
    "PATCH /invoices/:id": {
      "fields": [
        "amount",
        "date",
        "no",
        "party",
        "remark",
        "rev",
        "tax"
      ]
    },
    "PATCH /ledger/:id": {
      "fields": [
        "amount",
        "category",
        "expect_amount",
        "remark"
      ]
    },
    "PATCH /orders/:id": {
      "fields": [
        "ar_cat",
        "cost",
        "created_at",
        "customer",
        "deliver_date",
        "due_date",
        "item_name",
        "operator",
        "price",
        "rev",
        "tax_amt",
        "tax_kind",
        "tax_rate"
      ]
    },
    "PATCH /orders/:id/progress": {
      "fields": [
        "operator",
        "progress"
      ]
    },
    "PATCH /payables/:id": {
      "fields": [
        "amount",
        "created_at",
        "due_date",
        "operator",
        "remark",
        "rev",
        "supplier",
        "tax_amt",
        "tax_kind",
        "tax_rate"
      ]
    },
    "PATCH /prepaids/:id": {
      "fields": [
        "active",
        "name",
        "rev"
      ]
    },
    "PATCH /quotes/:id": {
      "fields": [
        "cost",
        "item",
        "note",
        "party",
        "price",
        "qty",
        "rev",
        "valid_days"
      ]
    },
    "PATCH /recon-log/:id": {
      "fields": [
        "done",
        "note",
        "rev"
      ]
    },
    "POST /accounts": {
      "fields": [
        "balance",
        "inv_default",
        "kind",
        "name",
        "opening"
      ]
    },
    "POST /advances": {
      "fields": [
        "account_id",
        "amount",
        "client_id",
        "created_at",
        "date",
        "party",
        "remark",
        "type"
      ]
    },
    "POST /ar/batch-cat": {
      "fields": [
        "cat",
        "cat_to",
        "dry",
        "due",
        "kw",
        "month",
        "status"
      ]
    },
    "POST /ar/batch-due": {
      "fields": [
        "cat",
        "cat_to",
        "dry",
        "due",
        "kw",
        "month",
        "status"
      ]
    },
    "POST /ar/fix-no-due": {
      "fields": [
        "dry",
        "due"
      ]
    },
    "POST /assets": {
      "fields": [
        "buy_date",
        "confirm",
        "cost",
        "life_years",
        "maint_last",
        "maint_months",
        "name",
        "residual_rate"
      ]
    },
    "POST /assets/:id/dispose": {
      "fields": [
        "account_id",
        "amount",
        "client_id",
        "date",
        "remark"
      ]
    },
    "POST /assets/:id/maint": {
      "fields": [
        "amount",
        "count",
        "date",
        "months",
        "push"
      ]
    },
    "POST /assets/run-depreciation": {
      "fields": [
        "*"
      ]
    },
    "POST /attachments": {
      "fields": [
        "b64",
        "mime",
        "name",
        "ref_id",
        "ref_type"
      ]
    },
    "POST /auth/change": {
      "fields": [
        "new_key",
        "old_key"
      ]
    },
    "POST /auth/demo": {
      "fields": [
        "key",
        "password"
      ]
    },
    "POST /auth/demo-builtin": {
      "fields": [
        "charCodeAt",
        "key",
        "length",
        "off",
        "toString"
      ]
    },
    "POST /auth/demo-state": {
      "fields": [
        "key"
      ]
    },
    "POST /auth/find-book": {
      "fields": [
        "key"
      ]
    },
    "POST /auth/recover": {
      "fields": [
        "code",
        "password"
      ]
    },
    "POST /auth/recover-code": {
      "fields": [
        "key"
      ]
    },
    "POST /auth/setup": {
      "fields": [
        "install_token",
        "key"
      ]
    },
    "POST /auth/staff": {
      "fields": [
        "key",
        "password"
      ]
    },
    "POST /auth/staff-off": {
      "fields": [
        "key",
        "note"
      ]
    },
    "POST /auth/super": {
      "fields": [
        "key",
        "password"
      ]
    },
    "POST /auth/super-state": {
      "fields": [
        "key"
      ]
    },
    "POST /backup-restore": {
      "fields": [
        "book",
        "confirm",
        "id",
        "t"
      ]
    },
    "POST /backup-to-notes": {
      "fields": [
        "all"
      ]
    },
    "POST /bank-auto-match": {
      "fields": [
        "account_id",
        "apply"
      ]
    },
    "POST /bank-flows/:id/match": {
      "fields": [
        "account_id",
        "category",
        "target_id",
        "target_type"
      ]
    },
    "POST /bank-flows/:id/unmatch": {
      "fields": [
        "*"
      ]
    },
    "POST /bank-import": {
      "fields": [
        "account_id",
        "text"
      ]
    },
    "POST /batch": {
      "fields": [
        "qs"
      ]
    },
    "POST /book-admin": {
      "fields": [
        "*",
        "amount",
        "book",
        "category",
        "date",
        "days",
        "in",
        "n",
        "name",
        "out",
        "push",
        "rate_drop",
        "total",
        "unpaid"
      ]
    },
    "POST /book-admin-key": {
      "fields": [
        "book",
        "password"
      ]
    },
    "POST /book-name": {
      "fields": [
        "name"
      ]
    },
    "POST /book-reset": {
      "fields": [
        "confirm",
        "keep_staff"
      ]
    },
    "POST /book-template/apply": {
      "fields": [
        "confirm",
        "tpl"
      ]
    },
    "POST /boss-key": {
      "fields": [
        "books",
        "key",
        "off"
      ]
    },
    "POST /boss-monthly": {
      "fields": [
        "month"
      ]
    },
    "POST /budgets": {
      "fields": [
        "amount",
        "category"
      ]
    },
    "POST /categories": {
      "fields": [
        "name",
        "type"
      ]
    },
    "POST /client-err": {
      "fields": [
        "msg",
        "page",
        "src"
      ]
    },
    "POST /cloud-backup": {
      "fields": [
        "*"
      ]
    },
    "POST /collect-config": {
      "fields": [
        "ap_raw",
        "ar_raw",
        "ar_soon",
        "avg_days",
        "label",
        "min_days",
        "month",
        "profit",
        "unpaid_amt"
      ]
    },
    "POST /credit-limits": {
      "fields": [
        "limit_amount",
        "note",
        "party"
      ]
    },
    "POST /db-clean": {
      "fields": [
        "days"
      ]
    },
    "POST /debts": {
      "fields": [
        "account_id",
        "kind",
        "lender",
        "operator",
        "pay_kind",
        "principal",
        "rate",
        "remark",
        "start_date",
        "term_months"
      ]
    },
    "POST /debts/:id/repay": {
      "fields": [
        "account_id",
        "amount",
        "date",
        "kind",
        "operator",
        "remark"
      ]
    },
    "POST /detect-import": {
      "fields": [
        "b64",
        "pri",
        "rows"
      ]
    },
    "POST /dunning-log": {
      "fields": [
        "broken",
        "channel",
        "d",
        "note",
        "party",
        "promise_date",
        "recovered",
        "type"
      ]
    },
    "POST /edit-request": {
      "fields": [
        "changes",
        "client_id",
        "id",
        "kind",
        "reason"
      ]
    },
    "POST /edit-requests/:id/approve": {
      "fields": [
        "*"
      ]
    },
    "POST /edit-requests/:id/cancel": {
      "fields": [
        "*"
      ]
    },
    "POST /edit-requests/:id/reject": {
      "fields": [
        "note"
      ]
    },
    "POST /expenses": {
      "fields": [
        "account_id",
        "amount",
        "category",
        "client_id",
        "confirm_dup",
        "created_at",
        "date",
        "operator",
        "remark"
      ]
    },
    "POST /fixed": {
      "fields": [
        "amount",
        "category",
        "day",
        "remark"
      ]
    },
    "POST /frame-prices": {
      "fields": [
        "end_date",
        "item",
        "note",
        "party",
        "price",
        "start_date",
        "unit"
      ]
    },
    "POST /handover-note": {
      "fields": [
        "appendChild",
        "note",
        "onclick",
        "removeChild",
        "textContent"
      ]
    },
    "POST /import": {
      "fields": [
        "confirm_dup",
        "fill_last",
        "text",
        "type"
      ]
    },
    "POST /import-all": {
      "fields": [
        "confirm",
        "mode",
        "pkg",
        "total",
        "unpaid"
      ]
    },
    "POST /import-pack": {
      "fields": [
        "b64",
        "confirm_dup",
        "dry",
        "file",
        "fill_last",
        "force",
        "name",
        "preview",
        "uploadId",
        "upload_id"
      ]
    },
    "POST /import-rows": {
      "fields": [
        "confirm_dup",
        "rows",
        "text",
        "type"
      ]
    },
    "POST /import-undo/:id": {
      "fields": [
        "*"
      ]
    },
    "POST /import-xlsx": {
      "fields": [
        "apply",
        "b64",
        "changes",
        "confirm_dup",
        "file",
        "preview",
        "skip",
        "type",
        "uploadId",
        "upload_id"
      ]
    },
    "POST /incomes": {
      "fields": [
        "account_id",
        "amount",
        "amt",
        "category",
        "client_id",
        "confirm_dup",
        "created_at",
        "date",
        "party",
        "remark",
        "tax"
      ]
    },
    "POST /invoice-from-order": {
      "fields": [
        "amount",
        "date",
        "no",
        "order_id",
        "rate",
        "tax"
      ]
    },
    "POST /invoice-skip": {
      "fields": [
        "order_id",
        "skip"
      ]
    },
    "POST /invoices": {
      "fields": [
        "amount",
        "date",
        "no",
        "order_id",
        "party",
        "remark",
        "tax",
        "type"
      ]
    },
    "POST /loans": {
      "fields": [
        "account_id",
        "amount",
        "client_id",
        "created_at",
        "date",
        "remark",
        "staff"
      ]
    },
    "POST /loans/:id/reimburse": {
      "fields": [
        "amount",
        "category",
        "client_id",
        "date",
        "remark"
      ]
    },
    "POST /loans/:id/return": {
      "fields": [
        "account_id",
        "amount",
        "b64",
        "date",
        "file",
        "uploadId",
        "upload_id"
      ]
    },
    "POST /material-moves": {
      "fields": [
        "allow_negative",
        "amount",
        "client_id",
        "date",
        "kind",
        "material",
        "note",
        "order_id",
        "party",
        "price",
        "qty",
        "unit"
      ]
    },
    "POST /materials": {
      "fields": [
        "min_qty",
        "name",
        "note",
        "unit"
      ]
    },
    "POST /migrate-apply": {
      "fields": [
        "confirm_dup",
        "cost_mode",
        "date",
        "margin_pct",
        "rows",
        "text",
        "type"
      ]
    },
    "POST /migrate-preview": {
      "fields": [
        "confirm_dup",
        "cost_mode",
        "date",
        "margin_pct",
        "rows",
        "text",
        "type"
      ]
    },
    "POST /modules": {
      "fields": [
        "books",
        "key",
        "off",
        "reset"
      ]
    },
    "POST /month-close": {
      "fields": [
        "confirm",
        "month"
      ]
    },
    "POST /month-lock": {
      "fields": [
        "month"
      ]
    },
    "POST /month-pack-run": {
      "fields": [
        "*"
      ]
    },
    "POST /networth-snapshot": {
      "fields": [
        "client_id",
        "month",
        "note"
      ]
    },
    "POST /onboarding/apply": {
      "fields": [
        "accounts",
        "amount",
        "ap",
        "ap_text",
        "ar",
        "ar_text",
        "client_id",
        "date",
        "k",
        "label",
        "month_add",
        "open",
        "pct",
        "term"
      ]
    },
    "POST /onboarding/dismiss": {
      "fields": [
        "*"
      ]
    },
    "POST /orders": {
      "fields": [
        "ar_cat",
        "client_id",
        "confirm_dup",
        "cost",
        "created_at",
        "customer",
        "date",
        "deliver_date",
        "due_date",
        "item_name",
        "operator",
        "price",
        "tax_amt",
        "tax_kind",
        "tax_rate"
      ]
    },
    "POST /orders/:id/apply-advance": {
      "fields": [
        "amount"
      ]
    },
    "POST /orders/:id/receive": {
      "fields": [
        "account_id",
        "amount",
        "client_id",
        "date",
        "inv",
        "inv_no",
        "kind",
        "reason",
        "settle",
        "tax",
        "tax_extra"
      ]
    },
    "POST /orders/:id/status": {
      "fields": [
        "date",
        "status"
      ]
    },
    "POST /orders/:id/writeoff": {
      "fields": [
        "amount",
        "reason"
      ]
    },
    "POST /orders/copy-month": {
      "fields": [
        "dry",
        "exclude",
        "from",
        "parties",
        "preview",
        "to"
      ]
    },
    "POST /outsource": {
      "fields": [
        "due_date",
        "item",
        "note",
        "order_id",
        "party",
        "price",
        "qty",
        "sent_date"
      ]
    },
    "POST /outsource/:id/back": {
      "fields": [
        "back_date"
      ]
    },
    "POST /parse-import": {
      "fields": [
        "text",
        "type"
      ]
    },
    "POST /party-merge": {
      "fields": [
        "client_id",
        "force",
        "from",
        "month",
        "to"
      ]
    },
    "POST /party-pin": {
      "fields": [
        "alias",
        "party",
        "pin"
      ]
    },
    "POST /party-staff": {
      "fields": [
        "party",
        "staff"
      ]
    },
    "POST /party-terms": {
      "fields": [
        "kind",
        "note",
        "party",
        "recon_cycle",
        "recon_day",
        "term_days"
      ]
    },
    "POST /party-terms/apply": {
      "fields": [
        "party"
      ]
    },
    "POST /pay-batch": {
      "fields": [
        "account_id",
        "amount",
        "client_id",
        "date",
        "remark",
        "supplier"
      ]
    },
    "POST /payables": {
      "fields": [
        "amount",
        "category",
        "client_id",
        "confirm_dup",
        "created_at",
        "date",
        "due_date",
        "operator",
        "remark",
        "supplier",
        "tax_amt",
        "tax_kind",
        "tax_rate"
      ]
    },
    "POST /payables/:id/apply-advance": {
      "fields": [
        "amount"
      ]
    },
    "POST /payables/:id/pay": {
      "fields": [
        "account_id",
        "amount",
        "client_id",
        "date",
        "inv",
        "inv_no",
        "kind",
        "reason",
        "settle",
        "tax",
        "tax_extra"
      ]
    },
    "POST /payables/:id/writeoff": {
      "fields": [
        "amount",
        "reason"
      ]
    },
    "POST /payroll/pay": {
      "fields": [
        "account_id",
        "amount",
        "client_id",
        "date",
        "month",
        "note",
        "worker",
        "workers"
      ]
    },
    "POST /phrases": {
      "fields": [
        "kind",
        "text"
      ]
    },
    "POST /pipeline-summary": {
      "fields": [
        "month"
      ]
    },
    "POST /prepaids": {
      "fields": [
        "account_id",
        "category",
        "months",
        "name",
        "remark",
        "start_date",
        "total"
      ]
    },
    "POST /profiles": {
      "fields": [
        "addr",
        "contact",
        "kind",
        "note",
        "party",
        "phone",
        "toString"
      ]
    },
    "POST /quick": {
      "fields": [
        "account_id",
        "client_id",
        "text"
      ]
    },
    "POST /quote-ack": {
      "fields": [
        "id",
        "ok",
        "t",
        "x"
      ]
    },
    "POST /quotes": {
      "fields": [
        "cost",
        "item",
        "margin",
        "note",
        "party",
        "price",
        "qty",
        "valid_days"
      ]
    },
    "POST /quotes/:id/send": {
      "fields": [
        "*"
      ]
    },
    "POST /quotes/:id/to-order": {
      "fields": [
        "*"
      ]
    },
    "POST /receive-batch": {
      "fields": [
        "account_id",
        "amount",
        "client_id",
        "customer",
        "date",
        "remark"
      ]
    },
    "POST /recon-confirm": {
      "fields": [
        "imported",
        "month",
        "note",
        "party",
        "system",
        "type"
      ]
    },
    "POST /recon-fix": {
      "fields": [
        "amount",
        "cut_amount",
        "cut_left",
        "gap",
        "imported",
        "mode",
        "month",
        "party",
        "state",
        "system",
        "type"
      ]
    },
    "POST /recon-fix-batch": {
      "fields": [
        "client_id",
        "month",
        "rows",
        "type"
      ]
    },
    "POST /recon-save": {
      "fields": [
        "month",
        "pct",
        "rows",
        "type"
      ]
    },
    "POST /reconcile": {
      "fields": [
        "text",
        "type"
      ]
    },
    "POST /report-head": {
      "fields": [
        "addr",
        "bank",
        "note",
        "phone",
        "title"
      ]
    },
    "POST /restore": {
      "fields": [
        "*",
        "data",
        "text"
      ]
    },
    "POST /rework": {
      "fields": [
        "cost",
        "date",
        "fault",
        "fix",
        "item",
        "kind",
        "note",
        "order_id",
        "party",
        "qty",
        "reason"
      ]
    },
    "POST /run-accrual": {
      "fields": [
        "*"
      ]
    },
    "POST /run-amort": {
      "fields": [
        "*"
      ]
    },
    "POST /run-backup": {
      "fields": [
        "*"
      ]
    },
    "POST /run-cron": {
      "fields": [
        "*"
      ]
    },
    "POST /run-fixed": {
      "fields": [
        "*"
      ]
    },
    "POST /seal": {
      "fields": [
        "note"
      ]
    },
    "POST /sign-secret-rotate": {
      "fields": [
        "confirm"
      ]
    },
    "POST /staff-perms": {
      "fields": [
        "modules",
        "scope",
        "self_only"
      ]
    },
    "POST /staff-users": {
      "fields": [
        "mods",
        "name",
        "pin"
      ]
    },
    "POST /staff-users/:id": {
      "fields": [
        "active",
        "mods",
        "name",
        "pin"
      ]
    },
    "POST /statement-ack": {
      "fields": [
        "ack",
        "amount",
        "length",
        "month",
        "note",
        "party",
        "push",
        "t",
        "type",
        "x"
      ]
    },
    "POST /statement-log": {
      "fields": [
        "channel",
        "force",
        "month",
        "note",
        "party",
        "type"
      ]
    },
    "POST /statement-log/:id/ack": {
      "fields": [
        "ack",
        "left",
        "note",
        "times"
      ]
    },
    "POST /statement-log/:id/resolve": {
      "fields": [
        "note"
      ]
    },
    "POST /target": {
      "fields": [
        "amt",
        "confirm_dup",
        "cost_mode",
        "date",
        "end",
        "id",
        "k",
        "margin_pct",
        "month",
        "order_add",
        "party",
        "profit",
        "receive",
        "rows",
        "t",
        "text",
        "tone",
        "type"
      ]
    },
    "POST /tax-remit": {
      "fields": [
        "account_id",
        "amount",
        "client_id",
        "date",
        "inv",
        "kind",
        "remark"
      ]
    },
    "POST /term-advice/apply": {
      "fields": [
        "fix_open",
        "mode",
        "parties",
        "type"
      ]
    },
    "POST /term-auto": {
      "fields": [
        "length",
        "on",
        "push",
        "times"
      ]
    },
    "POST /term-default": {
      "fields": [
        "days",
        "fill"
      ]
    },
    "POST /term-gap/apply": {
      "fields": [
        "action",
        "parties",
        "term_days",
        "unpaid"
      ]
    },
    "POST /track-ack": {
      "fields": [
        "ack",
        "flows",
        "id",
        "name",
        "note",
        "orders",
        "party",
        "t",
        "x"
      ]
    },
    "POST /transfer": {
      "fields": [
        "amount",
        "client_id",
        "date",
        "from",
        "remark",
        "to"
      ]
    },
    "POST /transfers": {
      "fields": [
        "amount",
        "client_id",
        "date",
        "from",
        "from_acc",
        "left",
        "remark",
        "skipped",
        "t",
        "times",
        "to",
        "to_acc"
      ]
    },
    "POST /trash/:id/restore": {
      "fields": [
        "*"
      ]
    },
    "POST /unseal": {
      "fields": [
        "confirm",
        "note"
      ]
    },
    "POST /upload-finish": {
      "fields": [
        "id",
        "upload_id"
      ]
    },
    "POST /upload-part": {
      "fields": [
        "b64",
        "data",
        "id",
        "seq",
        "upload_id"
      ]
    },
    "POST /upload-start": {
      "fields": [
        "name",
        "parts",
        "size"
      ]
    },
    "POST /wage-deducts": {
      "fields": [
        "amount",
        "created_at",
        "date",
        "days_since",
        "kind",
        "left",
        "month",
        "remark",
        "worker",
        "workers"
      ]
    },
    "POST /wage-rates": {
      "fields": [
        "item",
        "process",
        "rate",
        "unit",
        "worker"
      ]
    },
    "POST /wage-records": {
      "fields": [
        "rows"
      ]
    },
    "POST /wx-config": {
      "fields": [
        "appid",
        "fields",
        "secret",
        "tpl"
      ]
    },
    "POST /wx-login": {
      "fields": [
        "code"
      ]
    },
    "POST /wx-subscribed": {
      "fields": [
        "n",
        "openid"
      ]
    },
    "POST /wx-test": {
      "fields": [
        "*"
      ]
    },
    "POST /year-close": {
      "fields": [
        "confirm",
        "year"
      ]
    },
    "POST /year-open": {
      "fields": [
        "client_id",
        "confirm",
        "note",
        "year"
      ]
    }
  }
}
