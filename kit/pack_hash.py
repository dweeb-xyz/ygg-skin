#!/usr/bin/env python3
"""Python twin of kit/pack-hash.mjs (contract §2.2). Standard library only.

  pack_hash.py <pack dir> [--text]    print the pack id (or the PACK.sha256 text)
  pack_hash.py --vectors [file]       check kit/fixtures/hash-vectors.json (default); exit 0 if all pass

pack/ holds exactly what ships; PACK.sha256 = "<hex>  <path>\\n" per regular file, sorted bytewise by UTF-8 path;
the pack id = sha256 of those bytes. The brain implements the same rule in Rust and must agree on the vectors."""
import base64
import hashlib
import json
import os
import re
import sys


def sha256hex(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def safe_path(p) -> bool:
    return (isinstance(p, str) and p != "" and not p.startswith("/") and "\\" not in p
            and not re.search(r"[\x00-\x1f\x7f]", p) and all(s not in ("", ".", "..") for s in p.split("/")))


def key(p: str) -> bytes:  # bytewise order of the UTF-8 form (not locale order, not UTF-16 code unit order)
    return p.encode("utf-8")


def pack_text(entries) -> str:
    paths = [p for p, _ in entries]
    for p in paths:
        if not safe_path(p):
            raise ValueError("unsafe pack path: %r" % (p,))
    if len(set(paths)) != len(paths):
        raise ValueError("a path twice in the pack")
    return "".join("%s  %s\n" % (sha256hex(b), p) for p, b in sorted(entries, key=lambda e: key(e[0])))


def pack_id(text: str) -> str:
    return sha256hex(text.encode("utf-8"))


def pack_files(files: dict):
    if "skin.json" not in files:
        raise ValueError("no skin.json")
    text = pack_text(list(files.items()))
    return pack_id(text), text


def pack_dir(d: str):
    if not os.path.isfile(os.path.join(d, "skin.json")):
        raise ValueError("no skin.json in " + d)
    files = {}
    for root, dirs, names in os.walk(d, followlinks=False):
        for n in dirs + names:
            full = os.path.join(root, n)
            if os.path.islink(full):
                raise ValueError("not a regular file in the pack: " + os.path.relpath(full, d))
        for n in names:
            full = os.path.join(root, n)
            rel = os.path.relpath(full, d).replace(os.sep, "/")
            with open(full, "rb") as f:
                files[rel] = f.read()
    return pack_files(files)


def vector_files(v: dict) -> dict:
    return {p: (base64.b64decode(c["b64"]) if "b64" in c else c["text"].encode("utf-8")) for p, c in v["files"].items()}


def main(argv) -> int:
    pos = [a for a in argv if not a.startswith("--")]
    if "--vectors" in argv:
        path = pos[0] if pos else os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "hash-vectors.json")
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
        bad = 0
        for v in doc["vectors"]:
            try:
                got, text = pack_files(vector_files(v))
            except Exception as e:  # noqa: BLE001
                got, text = "error: %s" % e, None
            ok = got == v["id"] and text == v["text"]
            bad += 0 if ok else 1
            print("%s %s  %s" % ("ok  " if ok else "FAIL", v["name"], got))
        for v in doc.get("invalid", []):
            try:
                pack_files(vector_files(v))
                refused = False
            except Exception:  # noqa: BLE001
                refused = True
            bad += 0 if refused else 1
            print("%s refused: %s" % ("ok  " if refused else "FAIL", v["name"]))
        return 1 if bad else 0
    if not pos:
        print("usage: pack_hash.py <pack dir> [--text] | --vectors [file]", file=sys.stderr)
        return 2
    try:
        h, text = pack_dir(pos[0])
    except Exception as e:  # noqa: BLE001
        print("pack_hash: %s" % e, file=sys.stderr)
        return 1
    sys.stdout.write(text if "--text" in argv else h + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
