-- Allow accessory booking line items to be stored without a service_id.

ALTER TABLE booking_services
  ALTER COLUMN service_id DROP NOT NULL;
