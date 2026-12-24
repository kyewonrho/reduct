"""Private native worker. Caller owns an empty temporary working directory."""
import json
from pathlib import Path
import sys


def _limit(resource, kind, amount):
    _, ceiling = resource.getrlimit(kind)
    if ceiling != resource.RLIM_INFINITY:
        amount = min(amount, ceiling)
    resource.setrlimit(kind, (amount, amount))


def main():
    try:
        import resource
        _limit(resource, resource.RLIMIT_CORE, 0)
        _limit(resource, resource.RLIMIT_CPU, 16)
        _limit(resource, resource.RLIMIT_AS, 1400 * 1024 * 1024)
        _limit(resource, resource.RLIMIT_FSIZE, 5 * 1024 * 1024)
        _limit(resource, resource.RLIMIT_NOFILE, 128)
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        sys.path.insert(1, sys.argv[1])
        from kernel import analyze, DrawingError, MAX_BYTES
    except (ImportError, OSError, RuntimeError, ValueError, AttributeError):
        return 3
    source = Path("part.step")
    source.write_bytes(sys.stdin.buffer.read(MAX_BYTES + 1))
    try:
        result, status = analyze(source), 0
    except DrawingError as exc:
        result, status = {"error": str(exc)}, 2
    data = json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    if len(data) > 4_300_000:
        return 4
    Path("result.json").write_bytes(data)
    return status


if __name__ == "__main__":
    sys.exit(main())
