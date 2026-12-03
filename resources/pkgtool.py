# Py-num IDE - liệt kê / gỡ thư viện đã cài vào thư mục riêng của người dùng.
# pip không gỡ được gói nằm ngoài môi trường của nó, nên tự gỡ theo tệp RECORD.
# Cách dùng: pkgtool.py list <dir>  |  pkgtool.py uninstall <dir> <tên>
import json
import os
import re
import shutil
import sys


def norm(n):
    return re.sub(r"[-_.]+", "-", n).lower()


def dists(root):
    out = []
    if not os.path.isdir(root):
        return out
    for d in os.listdir(root):
        if not d.endswith(".dist-info"):
            continue
        meta = os.path.join(root, d, "METADATA")
        name = version = summary = None
        try:
            with open(meta, encoding="utf-8", errors="replace") as fh:
                for line in fh:
                    if line.startswith("Name:") and not name:
                        name = line[5:].strip()
                    elif line.startswith("Version:") and not version:
                        version = line[8:].strip()
                    elif line.startswith("Summary:") and not summary:
                        summary = line[8:].strip()
                    elif not line.strip():
                        break
        except OSError:
            continue
        if name:
            out.append({"name": name, "version": version or "", "summary": summary or "", "dir": d})
    return sorted(out, key=lambda x: x["name"].lower())


def uninstall(root, name):
    target = next((d for d in dists(root) if norm(d["name"]) == norm(name)), None)
    if not target:
        print(json.dumps({"ok": False, "error": "not installed"}))
        return
    info = os.path.join(root, target["dir"])
    removed = 0
    record = os.path.join(info, "RECORD")
    parents = set()
    if os.path.exists(record):
        with open(record, encoding="utf-8", errors="replace") as fh:
            for line in fh:
                rel = line.split(",")[0].strip()
                if not rel or rel.startswith(".."):
                    continue
                p = os.path.normpath(os.path.join(root, rel))
                if not p.startswith(os.path.normpath(root) + os.sep):
                    continue
                if os.path.isfile(p):
                    os.remove(p)
                    removed += 1
                    parents.add(os.path.dirname(p))
    shutil.rmtree(info, ignore_errors=True)
    # Xóa thư mục rỗng còn lại (kể cả __pycache__)
    for d in sorted(parents, key=len, reverse=True):
        while d.startswith(os.path.normpath(root) + os.sep):
            cache = os.path.join(d, "__pycache__")
            if os.path.isdir(cache) and not any(f for f in os.listdir(cache) if not f.endswith(".pyc")):
                shutil.rmtree(cache, ignore_errors=True)
            try:
                os.rmdir(d)
            except OSError:
                break
            d = os.path.dirname(d)
    print(json.dumps({"ok": True, "removed": removed, "name": target["name"]}))


if __name__ == "__main__":
    cmd, root = sys.argv[1], sys.argv[2]
    if cmd == "list":
        print(json.dumps(dists(root)))
    elif cmd == "uninstall":
        uninstall(root, sys.argv[3])
