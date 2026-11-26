-- A workflow run can own artifacts too: the benchmark report was only a file under work/runs/<id>/, lost with that directory.
ALTER TABLE artifacts DROP CONSTRAINT artifacts_owner_kind_check;
ALTER TABLE artifacts ADD CONSTRAINT artifacts_owner_kind_check CHECK (owner_kind IN ('benchmark_run', 'upload', 'workflow_run'));
