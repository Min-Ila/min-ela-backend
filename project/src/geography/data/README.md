# Geography reference data — Min-Ila

Source: UN OCHA / Humanitarian Data Exchange (HDX), Syrian Arab Republic — Subnational Administrative Boundaries (COD-AB), dataset v02.
- Dataset: https://data.humdata.org/dataset/cod-ab-syr
- License: [CC BY 3.0 IGO](https://creativecommons.org/licenses/by/3.0/igo/)
- Source archive: `syr_admin_boundaries.geojson.zip` supplied by the project owner; files dated 2026-01-26 in that archive.
- Modifications: selected 271 ADM3 polygons outside Damascus and 100 Damascus neighborhood polygons; trimmed Arabic names; added project area IDs and source metadata. Geometry coordinates are unchanged.

`areas.geojson` contains 371 features in WGS84 longitude/latitude order. Each feature has a string `areaId` matching the seeded BIGINT primary key, an HDX `sourceId` (P-code), `sourceLayer`, the parent governorate P-code and project ISO code, and the original Arabic name. Damascus features also carry the source grouping information when available. The file is reference data, not a live service-coverage map.

The paired migration `1796111725095-SeedAreas.ts` must only be run against the newly created, empty areas table, before any customer, inventory or orders data relies on it. It resolves governorates by existing ISO codes, never by assumed numeric IDs; all seeded zones and Google Place IDs are NULL. Explicit area IDs preserve a consistent GeoJSON mapping across environments. The identity sequence is advanced after insertion. Do not regenerate the ID assignments, replace the migration after applying it, or use the names as join keys. Renaming a DB area does not change areaId/sourceId. Future seeded regions must use new IDs and update reference data deliberately.

The GeoJSON file is not loaded by the current API. Asset packaging/loading will be implemented in the Location Validation phase. There are small boundary differences between the Damascus ADM3 polygon and its neighborhood union; do not silently infer area coverage for unmatched locations. This is not a nationwide neighborhood-level dataset.

Do not run rollback after real orders or addresses have relied on the areas. The rollback guard rejects changed data but cannot prove that no historical snapshot references an area.
