insert into depots (id, name, is_priority) values (1, 'Leeds', true);

insert into parcels (id, depot_id, tracking_code, recipient, postcode, weight_grams)
values (1, 1, 'PT-1001', 'Ada Okafor', 'LS1 4AP', 250);
