# Py-num IDE - ghi lại từng bước chạy của chương trình (giống Python Tutor).
# Cách dùng: tracer.py <file.py> <out.json>
# Đầu vào (input()) đọc từ stdin đã được chuẩn bị trước.
import builtins
import io
import json
import os
import sys
import types

MAX_STEPS = 3000
MAX_REPR = 160
MAX_ITEMS = 40

target = os.path.abspath(sys.argv[1])
out_path = sys.argv[2]

steps = []
buf = io.StringIO()
real_stdout = sys.stdout
stdin_lines = sys.stdin.read().splitlines()
stdin_pos = [0]


class StepLimit(Exception):
    pass


def fake_input(prompt=""):
    buf.write(str(prompt))
    if stdin_pos[0] >= len(stdin_lines):
        raise EOFError("Hết dữ liệu đầu vào: hãy điền thêm dòng vào ô 'Input' trước khi chạy từng dòng."
                       if os.environ.get("PYNUM_LANG") == "vi" else
                       "Ran out of input: add more lines to the 'Input' box before stepping through.")
    value = stdin_lines[stdin_pos[0]]
    stdin_pos[0] += 1
    buf.write(value + "\n")
    return value


def short(v):
    try:
        if isinstance(v, (list, tuple)) and len(v) > MAX_ITEMS:
            o, c = ("[", "]") if isinstance(v, list) else ("(", ")")
            r = o + ", ".join(repr(x) for x in v[:MAX_ITEMS]) + ", …" + c
        elif isinstance(v, dict) and len(v) > MAX_ITEMS:
            r = "{" + ", ".join(f"{k!r}: {x!r}" for k, x in list(v.items())[:MAX_ITEMS]) + ", …}"
        else:
            r = repr(v)
    except Exception as e:  # repr lỗi
        r = f"<repr failed: {type(e).__name__}>"
    if len(r) > MAX_REPR:
        r = r[: MAX_REPR - 1] + "…"
    return r


def type_name(v):
    if isinstance(v, types.FunctionType):
        return "function"
    if isinstance(v, type):
        return "class"
    return type(v).__name__


SKIP_GLOBALS = {"__name__", "__builtins__", "__doc__", "__file__", "__loader__",
                "__spec__", "__package__", "__cached__", "__annotations__"}


def collect(ns, is_global):
    out = []
    for k, v in ns.items():
        if k in SKIP_GLOBALS or (k.startswith("__") and k.endswith("__")):
            continue
        if isinstance(v, types.ModuleType):
            continue
        if isinstance(v, types.FunctionType):
            out.append([k, "function", f"<function {v.__name__}>"])
            continue
        if isinstance(v, type):
            out.append([k, "class", f"<class {v.__name__}>"])
            continue
        out.append([k, type_name(v), short(v)])
    return out


def snapshot(frame, event, arg):
    frames = []
    f = frame
    depth = 0
    while f is not None and depth < 12:
        if os.path.abspath(f.f_code.co_filename) == target:
            name = f.f_code.co_name
            is_mod = name == "<module>"
            frames.append({
                "name": "<module>" if is_mod else f"{name}()",
                "vars": collect(f.f_globals if is_mod else f.f_locals, is_mod),
            })
        f = f.f_back
        depth += 1
    step = {"l": frame.f_lineno, "e": event, "o": len(buf.getvalue()), "f": frames}
    if event == "return":
        step["r"] = short(arg)
    elif event == "exception":
        step["x"] = f"{arg[0].__name__}: {arg[1]}"
    return step


def tracer(frame, event, arg):
    if os.path.abspath(frame.f_code.co_filename) != target:
        return None
    if event in ("line", "return", "exception"):
        if len(steps) >= MAX_STEPS:
            raise StepLimit()
        steps.append(snapshot(frame, event, arg))
    return tracer


def main():
    result = {"steps": steps, "error": None, "truncated": False, "stdout": ""}
    try:
        with open(target, encoding="utf-8") as fh:
            src = fh.read()
        code = compile(src, target, "exec")
    except SyntaxError as e:
        result["error"] = {"type": "SyntaxError", "msg": str(e.msg), "line": e.lineno or 1}
        write(result)
        return

    g = {"__name__": "__main__", "__file__": target, "__builtins__": builtins}
    sys.path.insert(0, os.path.dirname(target))
    if os.environ.get("PYNUM_PKGS"):
        sys.path.insert(1, os.environ["PYNUM_PKGS"])
    old_input = builtins.input
    builtins.input = fake_input
    sys.stdout = buf
    sys.setrecursionlimit(400)
    sys.settrace(tracer)
    try:
        exec(code, g)
    except StepLimit:
        result["truncated"] = True
    except SystemExit:
        pass
    except BaseException as e:  # lỗi của chương trình người dùng
        tb = e.__traceback__
        line = None
        while tb is not None:
            if os.path.abspath(tb.tb_frame.f_code.co_filename) == target:
                line = tb.tb_lineno
            tb = tb.tb_next
        result["error"] = {"type": type(e).__name__, "msg": str(e), "line": line}
    finally:
        sys.settrace(None)
        sys.stdout = real_stdout
        builtins.input = old_input
    result["stdout"] = buf.getvalue()
    write(result)


def write(result):
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(result, fh, ensure_ascii=False)


if __name__ == "__main__":
    main()
