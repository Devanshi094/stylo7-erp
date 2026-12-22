// Drizzle table definitions for the tables the app reads/writes through the typed builder.
// DDL source of truth is src/db/migrations/*.sql (run by `npm run db:init`).
import { pgTable, text, integer, boolean, timestamp, serial, bigserial, date, customType } from 'drizzle-orm/pg-core';

// numeric columns surface as JS numbers (pg type parser is set in pool.ts)
const numeric = (name: string, _o?: { mode?: 'number' }) =>
  customType<{ data: number; driverData: string | number }>({ dataType: () => 'numeric', fromDriver: (v) => Number(v), toDriver: (v) => v })(name);

export const appUsers = pgTable('app_users', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const items = pgTable('items', {
  itemId: text('item_id').primaryKey(),
  name: text('name').notNull().unique(),
  stockGroup: text('stock_group'),
  category: text('category'),
  style: text('style'),
  size: text('size'),
  colour: text('colour'),
  unit: text('unit').notNull(),
  standardCost: numeric('standard_cost', { mode: 'number' }).notNull().default(0),
  sellingRate: numeric('selling_rate', { mode: 'number' }).notNull().default(0),
  openingQty: numeric('opening_qty', { mode: 'number' }).notNull().default(0),
  hsn: text('hsn'),
  gstRate: numeric('gst_rate', { mode: 'number' }).notNull().default(0),
  reorderLevel: numeric('reorder_level', { mode: 'number' }).notNull().default(0),
  active: boolean('active').notNull().default(true),
});

export const ledgers = pgTable('ledgers', {
  ledgerId: text('ledger_id').primaryKey(),
  name: text('name').notNull().unique(),
  groupName: text('group_name'),
  role: text('role'),
  billwise: boolean('billwise').notNull().default(false),
  creditDays: integer('credit_days'),
  email: text('email'),
  phone: text('phone'),
  gstin: text('gstin'),
  stateCode: text('state_code'),
  openingBalance: numeric('opening_balance', { mode: 'number' }).notNull().default(0),
});

export const vouchers = pgTable('vouchers', {
  voucherId: text('voucher_id').primaryKey(),
  voucherType: text('voucher_type').notNull(),
  voucherNumber: text('voucher_number').notNull().unique(),
  date: date('date').notNull(),
  partyLedgerId: text('party_ledger_id'),
  partyName: text('party_name'),
  narration: text('narration'),
  netAmount: numeric('net_amount', { mode: 'number' }).notNull().default(0),
  taxAmount: numeric('tax_amount', { mode: 'number' }).notNull().default(0),
  totalAmount: numeric('total_amount', { mode: 'number' }).notNull().default(0),
  posting: boolean('posting').notNull().default(true),
  source: text('source').notNull().default('import'),
  status: text('status').notNull().default('posted'),
  placeOfSupply: text('place_of_supply'),
  refVoucherId: text('ref_voucher_id'),
  createdBy: text('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const tallyOutbox = pgTable('tally_outbox', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  voucherId: text('voucher_id').notNull().unique(),
  remoteId: text('remote_id').notNull(),
  voucherType: text('voucher_type').notNull(),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
