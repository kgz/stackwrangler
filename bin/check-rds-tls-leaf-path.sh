#!/usr/bin/env bash
# Offline check (no stack): RDS TLS leaf dirs stay inside rds-instances/ and use
# the lowercased [a-z0-9-] id for both mint and remove (#1014 review).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MOD="$ROOT/localemu-patches/rds_tls.py"
[[ -f "$MOD" ]] || { echo "FAIL: missing $MOD" >&2; exit 1; }

python3 - "$MOD" <<'PY'
import importlib.util
import sys
import tempfile
from pathlib import Path

spec = importlib.util.spec_from_file_location("awsbox_rds_tls", sys.argv[1])
if spec is None or spec.loader is None:
    sys.exit("cannot load rds_tls")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

fails = []

def check(cond, msg):
    if not cond:
        fails.append(msg)

for raw, want in (
    ("awsbox-rds-clpin-1797657170", "awsbox-rds-clpin-1797657170"),
    ("MyId", "myid"),
    ("AwsBox-Rds-ClMix-1", "awsbox-rds-clmix-1"),
    (".", "db"),
    ("..", "db"),
    ("../x", "x"),
    ("a/../../b", "a-b"),
    ("", "db"),
):
    got = mod._safe_id(raw)
    check(got == want, f"_safe_id({raw!r}) = {got!r}, want {want!r}")
    check("/" not in got and got not in (".", ".."), f"_safe_id({raw!r}) unsafe: {got!r}")

with tempfile.TemporaryDirectory() as tmp:
    tls = Path(tmp) / "tls"
    inst = tls / mod.INSTANCES_DIRNAME
    for name in ("keep", "myid", "x", "db"):
        (inst / name).mkdir(parents=True)
        (inst / name / "server-cert.pem").write_text("x")
    (tls / "rds-ca.pem").write_text("ca")
    (Path(tmp) / "outside").mkdir()
    mod.TLS_DIR = tls

    for raw in (".", "..", "../outside", "../..", "/", ""):
        mod.remove_instance_leaf(raw)
    check(inst.is_dir(), "rds-instances/ removed by traversal id")
    check((tls / "rds-ca.pem").is_file(), "CA removed by traversal id")
    check((Path(tmp) / "outside").is_dir(), "dir outside TLS_DIR removed")
    check((inst / "db").is_dir(), "'db' leaf removed for an id that normalises to empty")
    check((inst / "keep").is_dir(), "unrelated leaf removed")

    # Symlinked leaves (outside TLS_DIR or onto a sibling leaf) drop only the link.
    outside = Path(tmp) / "outside"
    (outside / "server-cert.pem").write_text("x")
    (inst / "evil").symlink_to(outside, target_is_directory=True)
    (inst / "alias").symlink_to(inst / "keep", target_is_directory=True)
    mod.remove_instance_leaf("evil")
    mod.remove_instance_leaf("alias")
    check((outside / "server-cert.pem").is_file(), "removed through symlink to outside dir")
    check((inst / "keep" / "server-cert.pem").is_file(), "removed through symlink to sibling leaf")
    check(not (inst / "evil").is_symlink(), "outside symlink itself not dropped")
    check(not (inst / "alias").is_symlink(), "sibling symlink itself not dropped")

    mod.remove_instance_leaf("MyId")
    check(not (inst / "myid").exists(), "MyId did not remove rds-instances/myid")
    mod.remove_instance_leaf("../x")
    check(not (inst / "x").exists(), "'../x' should normalise to rds-instances/x")
    check((inst / "keep").is_dir(), "unrelated leaf removed")

if fails:
    for f in fails:
        print(f"FAIL: {f}", file=sys.stderr)
    sys.exit(1)
print("OK: rds TLS leaf path normalised and confined to rds-instances/")
PY
