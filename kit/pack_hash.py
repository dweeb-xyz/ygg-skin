#!/usr/bin/env python3
"""Python twin of kit/pack-hash.mjs (spec §2.2). Standard library only.

  pack_hash.py <pack dir> [--files]   print the pack hash
  pack_hash.py --vectors [file]       check kit/fixtures/hash-vectors.json (default); exit 0 if all pass

The brain implements the same rule in Rust and must agree on the vectors."""
import base64
import hashlib
import json
import os
import sys


def sha256hex(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def safe_path(p) -> bool:
    return (isinstance(p, str) and p != "" and not p.startswith("/") and "\\" not in p and "\0" not in p
            and all(s not in ("", ".", "..") for s in p.split("/")))


def pack_paths(manifest: dict) -> list:
    s = {"skin.json"}
    cand = []
    for v in (manifest.get("slots") or {}).values():
        cand.append(v if isinstance(v, str) else (v or {}).get("stage"))  # a slot is a path, or (main) {stage, recede}
    cand += list((manifest.get("themes") or {}).values())
    cand += [manifest.get("words"), manifest.get("preview")]
    for poses in (manifest.get("badge") or {}).values():  # badge stills: look -> pose -> path
        cand += list(poses.values())
    for p in cand:
        if p is None:
            continue
        if not safe_path(p):
            raise ValueError("unsafe pack path: %r" % (p,))
        s.add(p)
    # bytewise order of the UTF-8 form (not locale order, not UTF-16 code unit order)
    return sorted(s, key=lambda p: p.encode("utf-8"))


def hash_text(entries) -> str:
    rows = sorted(entries, key=lambda e: e[0].encode("utf-8"))
    return "".join("%s\t%s\n" % (p, sha256hex(b)) for p, b in rows)


def pack_hash_files(files: dict):
    if "skin.json" not in files:
        raise ValueError("no skin.json")
    paths = pack_paths(json.loads(files["skin.json"].decode("utf-8")))
    entries = []
    for p in paths:
        if p not in files:
            raise ValueError("pack file missing: " + p)
        entries.append((p, files[p]))
    text = hash_text(entries)
    return sha256hex(text.encode("utf-8")), paths, text


def pack_hash_dir(d: str):
    files = {}
    mf = os.path.join(d, "skin.json")
    if not os.path.isfile(mf):
        raise ValueError("no skin.json in " + d)
    with open(mf, "rb") as f:
        files["skin.json"] = f.read()
    for p in pack_paths(json.loads(files["skin.json"].decode("utf-8"))):
        fp = os.path.join(d, *p.split("/"))
        if not os.path.isfile(fp):
            raise ValueError("pack file missing: " + p)
        with open(fp, "rb") as f:
            files[p] = f.read()
    return pack_hash_files(files)


def vector_files(v: dict) -> dict:
    out = {}
    for p, c in v["files"].items():
        out[p] = base64.b64decode(c["b64"]) if "b64" in c else c["text"].encode("utf-8")
    return out


def main(argv) -> int:
    pos = [a for a in argv if not a.startswith("--")]
    if "--vectors" in argv:
        path = pos[0] if pos else os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "hash-vectors.json")
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
        bad = 0
        for v in doc["vectors"]:
            try:
                got, paths, text = pack_hash_files(vector_files(v))
            except Exception as e:  # noqa: BLE001
                got, paths, text = "error: %s" % e, None, None
            ok = got == v["sha256"] and paths == v["pack"] and text == v["text"]
            bad += 0 if ok else 1
            print("%s %s  %s" % ("ok  " if ok else "FAIL", v["name"], got))
        return 1 if bad else 0
    if not pos:
        print("usage: pack_hash.py <pack dir> [--files] | --vectors [file]", file=sys.stderr)
        return 2
    try:
        h, paths, _ = pack_hash_dir(pos[0])
    except Exception as e:  # noqa: BLE001
        print("pack_hash: %s" % e, file=sys.stderr)
        return 1
    print("\n".join(paths) if "--files" in argv else h)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
