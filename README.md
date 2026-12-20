# Consumables Traceability

Single-file web app (index.html) for stores: purchase order -> receive into stock (lot, shelf life, storage, qty, UOM, CoC) -> scan barcode to issue/return to Engine / Work Order -> full traceability and stock PDF export.

Runs as a claude.ai artifact; storage uses the artifact `db`, `assets` and `downloads` capabilities (collections: pos, units, tx).
