create table orders (
  id bigint generated always as identity primary key,
  warehouse_id bigint not null,
  reference text not null unique,
  recipient text not null,
  postcode text not null,
  status text not null,
  total_cents bigint not null,
  placed_at timestamptz not null
);

create index orders_warehouse_id_placed_at on orders (warehouse_id, placed_at desc);
create index orders_status_id on orders (status, id);
create index orders_recipient on orders (recipient);

create table order_lines (
  id bigint generated always as identity primary key,
  order_id bigint not null references orders (id),
  sku text not null,
  quantity integer not null
);

create index order_lines_order_id on order_lines (order_id);

create table carrier_accounts (
  id bigint generated always as identity primary key,
  merchant_id bigint not null,
  carrier_code text not null,
  account_number text not null
);

create table shelves (
  id bigint generated always as identity primary key,
  warehouse_id bigint not null,
  sku text not null,
  quantity integer not null,
  reorder_level integer not null
);

create index shelves_warehouse_id_id on shelves (warehouse_id, id);

create table tracking_scans (
  id bigint generated always as identity primary key,
  shipment_id bigint not null,
  depot_name text not null,
  scanned_at timestamptz not null
);

create index tracking_scans_shipment_id on tracking_scans (shipment_id, scanned_at desc);
