-- Coordinate cache for Perfect Match distances.
-- Markets are stored by business address ("market:<id>"), promotors only by
-- postal code ("plz:<plz>"); no personal street addresses are cached.
create table if not exists public.geo_points (
  key text primary key,
  lat double precision not null,
  lng double precision not null,
  label text,
  source text not null default 'nominatim',
  updated_at timestamptz not null default now()
);

alter table public.geo_points enable row level security;
revoke all on table public.geo_points from anon, authenticated;

comment on table public.geo_points is 'Geocoding cache (service role only): market addresses and postal-code centroids for Perfect Match distances.';
