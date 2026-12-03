-- Export now materializes authorized identifiers once into a transaction-local indexed table.
-- Remove the superseded experimental global FIFO index without changing documents or applied migration history.
DROP INDEX "Document_export_fifo_idx";
