create table depots (
    id bigserial primary key,
    name text not null,
    is_priority boolean not null default false
);

create table parcels (
    id bigserial primary key,
    depot_id bigint not null references depots (id),
    tracking_code text not null unique,
    recipient text not null,
    postcode text not null,
    weight_grams integer not null
);

create index parcels_depot_id on parcels (depot_id, id);
create index parcels_postcode on parcels (postcode, id desc);

create table scans (
    parcel_id bigint not null references parcels (id),
    location text not null,
    scanned_at bigint not null
);

create index scans_parcel_id_scanned_at on scans (parcel_id, scanned_at desc);

create table carrier_rates (
    carrier text not null,
    max_weight_grams integer not null,
    price_cents integer not null,
    primary key (carrier, max_weight_grams)
);

create index carrier_rates_price on carrier_rates (price_cents, carrier);
