# What the editor asks while one types: suggestions, parameters, mistakes and
# the layout. In a Python of its own, since the other one may be busy.

import ast
import json
import os
import re
import traceback
import warnings

os.environ["PYGAME_HIDE_SUPPORT_PROMPT"] = "1"

import jedi

PROJECT = "/project"

jedi.settings.call_signatures_validity = 0
os.makedirs(PROJECT, exist_ok=True)
_environment = jedi.InterpreterEnvironment()


def _script(path, source):
    path = f"{PROJECT}/{path}"
    # As when the program runs, next to it. The other directories are there since programs can add them, too.
    directories = [directory for directory, _, files in os.walk(PROJECT) if any(name.endswith(".py") for name in files)]
    project = jedi.Project(PROJECT, added_sys_path=[os.path.dirname(path), *directories], smart_sys_path=False)
    return jedi.Script(source, path=path, project=project, environment=_environment)


def tidy():
    """Jedi overlooks the description of a library that is there itself. It is not needed here."""
    for directory, _, files in os.walk("/lib/python3.14/site-packages"):
        described = {name[:-4] for name in files if name.endswith(".pyi")}
        for name in files:
            if name.endswith(".so") and name.partition(".")[0] in described:
                os.unlink(os.path.join(directory, name))


def _place(source, offset):
    before = source[:offset]
    return before.count("\n") + 1, offset - (before.rfind("\n") + 1)


_LIMIT = 300


def complete(path, source, offset):
    line, column = _place(source, offset)
    found = _script(path, source).complete(line, column)
    word = re.search(r"\w*$", source[:offset]).group()
    items = []
    for i, name in enumerate(found):
        # What begins with an underscore is there for those who ask for it.
        if name.name.startswith("_") and not word.startswith("_"):
            continue
        # Of a keyword parameter, "end=".
        items.append({"name": name.name_with_symbols, "kind": name.type})
        if len(items) == _LIMIT:
            break
    return json.dumps({"start": offset - len(word), "items": items})


def describe(path, source, offset, wanted):
    """What a suggestion is for, asked for only the one that is chosen."""
    line, column = _place(source, offset)
    for name in _script(path, source).complete(line, column):
        if name.name_with_symbols == wanted:
            return _doc(name)
    return ""


def _doc(name):
    try:
        text = name.docstring()
    except Exception:
        return ""
    return text[:600].strip()


def hint(path, source, offset):
    line, column = _place(source, offset)
    found = _script(path, source).get_signatures(line, column)
    signatures = []
    active = 0
    for signature in found[:6]:
        parameters = [re.sub(r"^param ", "", parameter.description).strip() for parameter in signature.params]
        if signature.index is not None:
            active = signature.index
        signatures.append({"name": signature.name, "parameters": parameters, "open": bool(parameters) and parameters[-1].startswith("*"), "doc": _first(signature)})
    if not signatures:
        return "null"
    bracket_line, bracket_column = found[0].bracket_start
    start = sum(len(text) + 1 for text in source.split("\n")[: bracket_line - 1]) + bracket_column + 1
    return json.dumps({"start": start, "active": active, "signatures": signatures})


def _first(signature):
    try:
        text = signature.docstring(raw=True).strip()
    except Exception:
        return ""
    return text.split("\n\n")[0].replace("\n", " ")[:300]


def _words(error):
    """With the word of Python that was probably meant."""
    return list(traceback.TracebackException.from_exception(error).format_exception_only())[-1].strip()


def check(path, source):
    """Where Python does not understand the code, or null."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        try:
            compile(source, path, "exec", ast.PyCF_ALLOW_TOP_LEVEL_AWAIT, dont_inherit=True)
        except SyntaxError as error:
            line = error.lineno or 1
            column = error.offset or 1
            same = error.end_lineno == error.lineno
            return json.dumps({"line": line, "column": column, "end": (error.end_offset or 0) if same else 0, "message": _words(error)})
        except Exception:
            return "null"
    return "null"


def format(source):
    """Only the space in it and around it: what the code says stays the same."""
    import autopep8

    try:
        tree = ast.dump(ast.parse(source))
    except (SyntaxError, ValueError):
        return source
    # Imports stay where they are, long lines as they are, and nothing is written in another way.
    result = autopep8.fix_code(source, {"ignore": ["E4", "E5", "E7", "W5", "W6"], "max_line_length": 1000})
    try:
        return result if ast.dump(ast.parse(result)) == tree else source
    except SyntaxError:
        return source
