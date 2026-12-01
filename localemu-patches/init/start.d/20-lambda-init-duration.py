"""Add Init Duration to the first REPORT of each Lambda execution environment (#690).

localemu's RAPID binary never emits ``Init Duration``. On AWS, the first
invoke in a new environment logs it (container start → runtime ready) and
Billed Duration includes that time for managed runtimes.

Record start→ready on ExecutionEnvironment.start and rewrite the first
invoke's REPORT logs (after DockerRuntimeExecutor.invoke / #688 Max Memory
Used rewrite) so LogResult and CloudWatch match the AWS shape.
"""

from __future__ import annotations

import logging
import math
import re
import time

LOG = logging.getLogger("localemu.awsbox.lambda_init_duration")

_HANDLER_DURATION_RE = re.compile(r"(?:\t|^)Duration:\s*(\d+(?:\.\d+)?)\s*ms")
_BILLED_RE = re.compile(r"(Billed Duration:\s*)(\d+)(\s*ms)")
_INIT_PRESENT_RE = re.compile(r"Init Duration:")
_ATTR_MS = "_awsbox_init_duration_ms"
_ATTR_PENDING = "_awsbox_init_duration_pending"


def _inject_init_duration(logs: str | None, init_ms: float) -> str | None:
    if logs is None or init_ms is None:
        return logs
    init_ms = max(0.0, float(init_ms))
    init_field = f"\tInit Duration: {init_ms:.2f} ms"
    out_lines: list[str] = []
    for line in logs.splitlines(keepends=True):
        core = line.rstrip("\r\n")
        ending = line[len(core) :]
        if "REPORT RequestId:" not in core or _INIT_PRESENT_RE.search(core):
            out_lines.append(line)
            continue
        dur_m = _HANDLER_DURATION_RE.search(core)
        if dur_m is not None:
            billed = math.ceil(float(dur_m.group(1)) + init_ms)
            core = _BILLED_RE.sub(rf"\g<1>{billed}\g<3>", core, count=1)
        status_idx = core.find("\tStatus:")
        if status_idx >= 0:
            core = core[:status_idx] + init_field + core[status_idx:]
        else:
            core = core.rstrip("\t") + init_field
        out_lines.append(core + ending)
    return "".join(out_lines)


def _patch_lambda() -> None:
    from localemu.services.lambda_.invocation.execution_environment import (
        ExecutionEnvironment,
    )

    original_start = ExecutionEnvironment.start
    original_invoke = ExecutionEnvironment.invoke

    def start(self) -> None:
        t0 = time.perf_counter()
        try:
            original_start(self)
        except Exception:
            setattr(self, _ATTR_MS, None)
            setattr(self, _ATTR_PENDING, False)
            raise
        setattr(self, _ATTR_MS, (time.perf_counter() - t0) * 1000.0)
        setattr(self, _ATTR_PENDING, True)

    def invoke(self, invocation):
        result = original_invoke(self, invocation)
        if not getattr(self, _ATTR_PENDING, False):
            return result
        init_ms = getattr(self, _ATTR_MS, None)
        setattr(self, _ATTR_PENDING, False)
        if result is not None and result.logs and init_ms is not None:
            result.logs = _inject_init_duration(result.logs, init_ms)
        return result

    ExecutionEnvironment.start = start
    ExecutionEnvironment.invoke = invoke


_patch_lambda()
LOG.info("Lambda REPORT Init Duration on cold start installed (#690)")
