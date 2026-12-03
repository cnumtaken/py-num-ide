# Py-num IDE - trình chạy code của người dùng.
# Chạy file như "python file.py" nhưng: thêm thư mục của file vào sys.path,
# ẩn các dòng traceback nội bộ và in gợi ý tiếng Việt cho lỗi hay gặp.
import os
import runpy
import sys
import traceback

LANG = os.environ.get("PYNUM_LANG", "en")

HINTS_VI = {
    "IndexError": "Chỉ số vượt quá độ dài danh sách/chuỗi. Nhớ: chỉ số bắt đầu từ 0, phần tử cuối là a[len(a)-1] hoặc a[-1].",
    "NameError": "Dùng một tên (biến/hàm) chưa được tạo. Kiểm tra lỗi chính tả hoặc thứ tự gán.",
    "TypeError": "Sai kiểu dữ liệu, ví dụ cộng chuỗi với số. input() luôn trả về chuỗi, cần int(...) nếu muốn số.",
    "ValueError": "Giá trị không hợp lệ, ví dụ int('abc'). Kiểm tra dữ liệu nhập vào.",
    "ZeroDivisionError": "Chia cho 0. Kiểm tra mẫu số trước khi chia.",
    "IndentationError": "Thụt lề sai. Python dùng thụt lề (4 dấu cách) để xác định khối lệnh.",
    "SyntaxError": "Sai cú pháp: thiếu dấu ':' sau if/for/def/while, thiếu ngoặc hoặc dấu nháy.",
    "KeyError": "Khóa không có trong dict. Dùng d.get(k) hoặc kiểm tra 'k in d' trước.",
    "AttributeError": "Đối tượng không có thuộc tính/phương thức đó. Ví dụ list có append, chuỗi thì không.",
    "RecursionError": "Đệ quy quá sâu: hàm gọi lại chính nó mà không có điều kiện dừng.",
    "ModuleNotFoundError": "Chưa cài thư viện này. Bấm nút Cài ngay bên dưới, hoặc mở tab Thư viện.",
}
HINTS_EN = {
    "IndexError": "The index is past the end of the list/string. Indexes start at 0; the last item is a[len(a)-1] or a[-1].",
    "NameError": "A name (variable/function) is used before it exists. Check spelling and the order of assignments.",
    "TypeError": "Wrong data type, e.g. adding a string to a number. input() always returns a string; use int(...) for numbers.",
    "ValueError": "Invalid value, e.g. int('abc'). Check the input data.",
    "ZeroDivisionError": "Division by zero. Check the divisor before dividing.",
    "IndentationError": "Wrong indentation. Python uses indentation (4 spaces) to mark blocks.",
    "SyntaxError": "Syntax error: a missing ':' after if/for/def/while, or a missing bracket or quote.",
    "KeyError": "That key isn't in the dict. Use d.get(k) or check 'k in d' first.",
    "AttributeError": "The object has no such attribute/method. E.g. lists have append, strings don't.",
    "RecursionError": "Recursion too deep: a function keeps calling itself without a stopping condition.",
    "ModuleNotFoundError": "This library isn't installed yet. Click Install below, or open the Packages tab.",
}
HINTS = HINTS_VI if LANG == "vi" else HINTS_EN


def _is_internal(filename: str) -> bool:
    here = os.path.abspath(__file__)
    return (
        filename.endswith("runpy.py")
        or "<frozen runpy>" in filename
        or os.path.abspath(filename) == here
    )


def main() -> None:
    if len(sys.argv) < 2:
        print("Usage: run.py <file.py>", file=sys.stderr)
        sys.exit(2)
    target = os.path.abspath(sys.argv[1])
    sys.argv = [target] + sys.argv[2:]
    sys.path.insert(0, os.path.dirname(target))
    if os.environ.get("PYNUM_PKGS"):
        sys.path.insert(1, os.environ["PYNUM_PKGS"])
    if os.environ.get("PYNUM_ECHO_INPUT"):
        # Chế độ so sánh: in lại giá trị đã nhập giống như khi gõ trong terminal
        import builtins
        _input = builtins.input

        def echo_input(prompt=""):
            value = _input(prompt)
            sys.stdout.write(value + "\n")
            return value

        builtins.input = echo_input
    try:
        runpy.run_path(target, run_name="__main__")
    except SystemExit:
        raise
    except KeyboardInterrupt:
        print("\nĐã dừng (KeyboardInterrupt)." if LANG == "vi" else "\nStopped (KeyboardInterrupt).", file=sys.stderr)
        sys.exit(130)
    except BaseException:
        et, ev, tb = sys.exc_info()
        frames = [f for f in traceback.extract_tb(tb) if not _is_internal(f.filename)]
        sys.stdout.flush()
        if frames:
            print("Traceback (most recent call last):", file=sys.stderr)
            print("".join(traceback.format_list(frames)), end="", file=sys.stderr)
        print("".join(traceback.format_exception_only(et, ev)), end="", file=sys.stderr)
        hint = HINTS.get(et.__name__ if et else "")
        if hint:
            print(f"💡 {'Gợi ý' if LANG == 'vi' else 'Hint'}: {hint}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
