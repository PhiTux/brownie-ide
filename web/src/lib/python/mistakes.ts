// What Python says about a mistake, in the user's language and with what helps.
// The console shows Python's own words; tests/mistakes.test.ts has examples.

import { m } from '../paraglide/messages';

/** The line of a mistake. Column and end begin with 1; an end of 0 is that of the line. */
interface Spot {
	text: string;
	column: number;
	end: number;
}

const kinds: Record<string, () => string> = {
	str: m.pyerr_kind_str,
	int: m.pyerr_kind_int,
	float: m.pyerr_kind_float,
	bool: m.pyerr_kind_bool,
	list: m.pyerr_kind_list,
	tuple: m.pyerr_kind_tuple,
	dict: m.pyerr_kind_dict,
	set: m.pyerr_kind_set,
	NoneType: m.pyerr_kind_none,
	function: m.pyerr_kind_function,
	builtin_function_or_method: m.pyerr_kind_function,
	method: m.pyerr_kind_function,
	module: m.pyerr_kind_module
};
/** "int (whole number)" */
function kindOf(type: string): string {
	const name = type === 'NoneType' ? 'None' : /^(builtin_function_or_)?method$/.test(type) ? 'function' : type;
	return Object.hasOwn(kinds, type) ? `${name} (${kinds[type]()})` : name;
}

/** "f()", and for a class what one writes to make an object. */
const callOf = (name: string) => name.replace(/^.*<locals>\./, '').replace(/\.__init__\(\)$/, '()');
const listOf = (names: string) => [...names.matchAll(/'([^']+)'/g)].map(([, name]) => name).join(', ');
const fileOf = (path: string) => path.replace(/^.*\/project\//, '');

function operator(sign: string, left: string, right: string): string {
	const values = { operator: sign, left: kindOf(left), right: kindOf(right) };
	const types = [left, right];
	if (types.includes('NoneType')) return m.pyerr_operator_none(values);
	return types.includes('str') && types.some((type) => type === 'int' || type === 'float') ? m.pyerr_operator_text(values) : m.pyerr_operator(values);
}

function attribute(type: string, name: string): string {
	if (type === 'NoneType') return m.pyerr_attribute_none({ name });
	const values = { kind: kindOf(type), name };
	if (['str', 'list', 'tuple', 'dict', 'set'].includes(type) && /^(length|lenght|len|size|count)$/i.test(name)) return m.pyerr_attribute_length(values);
	const text = m.pyerr_attribute(values);
	return type === 'list' && /^(add|push|push_back)$/.test(name) ? m.pyerr_meant({ text, name: 'append' }) : text;
}

function name(name: string): string {
	return name === 'self' ? m.pyerr_name_self() : m.pyerr_name_hint({ name });
}

function tooMany(call: string, wanted: string, given: string): string {
	const called = callOf(call);
	const values = { name: called, wanted, given };
	const isMethod = call.replace(/^.*<locals>\./, '').includes('.');
	if (isMethod && wanted === '0') return m.pyerr_self_missing({ name: called });
	return isMethod ? m.pyerr_too_many_self(values) : m.pyerr_too_many(values);
}

const blocks: Record<string, string> = { 'function definition': 'def', 'class definition': 'class' };
const none = '(?:no|exactly one|one|\\d+)';
const numbers: Record<string, string> = { no: '0', one: '1', 'exactly one': '1' };

/** What comes after the type, without what Python suggests. The first that fits counts. */
const rules: [type: string, message: RegExp, explain: (...parts: string[]) => string][] = [
	// Names and what belongs to an object.
	['NameError', /^name '(.+?)' is not defined(?:\. Did you forget to import '(.+?)')?/, (it, module) => (module ? m.pyerr_name_import({ name: it, module }) : name(it))],
	['NameError', /^cannot access free variable '(.+?)'/, (name) => m.pyerr_free({ name })],
	['UnboundLocalError', /^cannot access local variable '(.+?)'/, (name) => m.pyerr_unbound({ name })],
	['', /module '(.+?)' has no attribute '.+?' \(consider renaming '(.+?)'/, (module, file) => m.pyerr_shadowed({ module, file: fileOf(file) })],
	['ImportError', /from '(.+?)' \(consider renaming '(.+?)'/, (module, file) => m.pyerr_shadowed({ module, file: fileOf(file) })],
	['', /partially initialized module '(.+?)'/, (name) => m.pyerr_circular({ name })],
	['AttributeError', /^module '(.+?)' has no attribute '(.+?)'/, (module, name) => m.pyerr_attribute_module({ module, name })],
	['AttributeError', /^(?:type object )?'(.+?)' (?:object )?has no attribute '(.+?)'/, attribute],
	['AttributeError', /^property '(.+?)' of '.+?' object has no setter/, (name) => m.pyerr_no_setter({ name })],
	// Calculating and comparing.
	['TypeError', /^can only concatenate str \(not "(.+?)"\) to str/, (type) => m.pyerr_text_plus({ kind: kindOf(type) })],
	['TypeError', /^can only concatenate (\w+) \(not "(.+?)"\)/, (left, right) => m.pyerr_plus_same({ left: kindOf(left), right: kindOf(right) })],
	['TypeError', /^unsupported operand type\(s\) for (\S+)(?: or .+?)?: '(.+?)' and '(.+?)'/, operator],
	['TypeError', /^'(.+?)' not supported between instances of '(.+?)' and '(.+?)'/, operator],
	['TypeError', /^bad operand type for unary (.): '(.+?)'/, (operator, type) => m.pyerr_unary({ operator, kind: kindOf(type) })],
	['TypeError', /^bad operand type for (\w+)\(\): '(.+?)'/, (_, type) => m.pyerr_need_number({ kind: kindOf(type) })],
	['TypeError', /^can't multiply sequence by non-int of type '(.+?)'/, (type) => m.pyerr_times({ kind: kindOf(type) })],
	['ZeroDivisionError', /by zero|modulo|to a negative power/, () => m.pyerr_zero()],
	['OverflowError', /math range error|Numerical result out of range|too large/, () => m.pyerr_overflow()],
	['ValueError', /^Exceeds the limit \(\d+ digits\) for integer string/, () => m.pyerr_digits()],
	['ValueError', /^expected a nonnegative input/, () => m.pyerr_math_negative()],
	['ValueError', /^expected a positive input/, () => m.pyerr_math_positive()],
	// Making one kind of value of another one.
	['ValueError', /^(?:invalid literal for int\(\) with base \d+|could not convert string to float): (?:''|'\s+')$/, () => m.pyerr_number_empty()],
	['ValueError', /^invalid literal for int\(\) with base \d+: ('[-+]?\d*[.,]\d+')$/, (value) => m.pyerr_int_literal_float({ value })],
	['ValueError', /^invalid literal for int\(\) with base \d+: (.+)$/, (value) => m.pyerr_int_literal({ value })],
	['ValueError', /^could not convert string to float: ('[-+]?\d*,\d+')$/, (value) => m.pyerr_float_literal_comma({ value })],
	['ValueError', /^could not convert string to float: (.+)$/, (value) => m.pyerr_float_literal({ value })],
	['TypeError', /^(int|float)\(\) argument must be .+, not '(.+?)'/, (name, type) => m.pyerr_convert({ name, kind: kindOf(type) })],
	['TypeError', /^(?:'(.+?)' object cannot be interpreted as an integer or float|must be real number, not (.+))$/, (a, b) => m.pyerr_need_number({ kind: kindOf(a ?? b) })],
	['TypeError', /^'(.+?)' object cannot be interpreted as an integer$/, (type) => m.pyerr_need_int({ kind: kindOf(type) })],
	// Lists, texts and dictionaries.
	['IndexError', /^pop index out of range/, () => m.pyerr_index({ what: m.pyerr_index_list() })],
	['IndexError', /^(.*) (?:assignment )?index out of range$/, (what) => m.pyerr_index({ what: ({ list: m.pyerr_index_list, tuple: m.pyerr_index_tuple, string: m.pyerr_index_string }[what] ?? m.pyerr_index_other)() })],
	['IndexError', /^pop from empty list/, () => m.pyerr_pop_empty()],
	['IndexError', /^Cannot choose from an empty sequence/, () => m.pyerr_choice_empty()],
	['IndexError', /^Replacement index \d+ out of range/, () => m.pyerr_format_few()],
	['KeyError', /^('.*'|".*"|-?[\d.]+|\(.*\)|True|False|None)$/, (key) => m.pyerr_key({ key })],
	['ValueError', /^list\.(?:remove|index)\(x\): x not in list|is not in list$/, () => m.pyerr_not_in_list()],
	['ValueError', /^substring not found/, () => m.pyerr_not_in_text()],
	['TypeError', /^(?:string|list|tuple|range|byte) (?:indices|index) must be integers?(?: or slices)?, not '?(.+?)'?$/, (type) => m.pyerr_index_kind({ kind: kindOf(type) })],
	['TypeError', /^'(.+?)' object is not subscriptable/, (type) => m.pyerr_not_subscriptable({ kind: kindOf(type) })],
	['TypeError', /^'(.+?)' object (?:does not|doesn't) support item (?:assignment|deletion)/, (type) => m.pyerr_not_assignable({ kind: kindOf(type) })],
	['TypeError', /^cannot unpack non-iterable (.+?) object/, (type) => m.pyerr_unpack_one({ kind: kindOf(type) })],
	['TypeError', /^'(.+?)' object is not iterable/, (type) => (type === 'int' ? m.pyerr_not_iterable_int : m.pyerr_not_iterable)({ kind: kindOf(type) })],
	['TypeError', /^argument of type '(.+?)' is not (?:a container or )?iterable/, (type) => m.pyerr_not_iterable({ kind: kindOf(type) })],
	['ValueError', /^too many values to unpack \(expected (\d+)(?:, got (\d+))?\)/, (wanted, given) => m.pyerr_unpack_many({ wanted, given: given ?? '> ' + wanted })],
	['ValueError', /^not enough values to unpack \(expected (at least )?(\d+), got (\d+)\)/, (least, count, given) => m.pyerr_unpack_few({ wanted: least ? m.pyerr_at_least({ count }) : count, given })],
	['TypeError', /unhashable type: '(.+?)'/, (type) => m.pyerr_unhashable({ kind: kindOf(type) })],
	['TypeError', /^object of type '(.+?)' has no len\(\)/, (type) => m.pyerr_no_len({ kind: kindOf(type) })],
	['ValueError', /^(max|min)\(\) (?:iterable argument is empty|arg is an empty sequence)/, (name) => m.pyerr_max_empty({ name })],
	['RuntimeError', /changed size during iteration/, () => m.pyerr_changed_size()],
	// Calls.
	['TypeError', /^(\S+\(\)) missing (\d+) required (?:positional|keyword-only) arguments?: (.+)$/, (call, count, names) => {
		const values = { name: callOf(call), names: listOf(names) };
		return count === '1' ? m.pyerr_missing_one(values) : m.pyerr_missing_many({ ...values, count });
	}],
	['TypeError', /^(\S+\(\)) takes (\d+) positional arguments? but (\d+) (?:was|were) given/, tooMany],
	['TypeError', /^(\S+\(\)) takes from (\d+) to (\d+) positional arguments but (\d+) were given/, (call, from, to, given) => tooMany(call, m.pyerr_range_of({ from, to }), given)],
	['TypeError', new RegExp(`^(\\S+\\(\\)) takes (at least |at most )?(${none})(?: positional| keyword)? arguments? \\((\\d+) given\\)`), (name, limit, count, given) => m.pyerr_count_wrong({ name, given, wanted: limited(limit, numbers[count] ?? count) })],
	['TypeError', /^(\w+) expected (at least |at most )?(\d+) arguments?, got (\d+)/, (name, limit, count, given) => m.pyerr_count_wrong({ name: `${name}()`, given, wanted: limited(limit, count) })],
	['TypeError', /^(\S+\(\)) got an unexpected keyword argument '(.+?)'/, (call, argument) => m.pyerr_keyword_argument({ name: callOf(call), argument })],
	['TypeError', /^(\S+\(\)) got multiple values for argument '(.+?)'/, (call, argument) => m.pyerr_twice({ name: callOf(call), argument })],
	['TypeError', /^'(.+?)' object is not callable/, (type) => m.pyerr_not_callable({ kind: kindOf(type) })],
	['TypeError', /^Can't instantiate abstract class (\S+) without an implementation for abstract methods? (.+)$/, (name, names) => m.pyerr_abstract({ name, names: listOf(names) })],
	['TypeError', /^__init__\(\) should return None/, () => m.pyerr_init_return()],
	['RecursionError', /^/, () => m.pyerr_recursion()],
	['AssertionError', /^$/, () => m.pyerr_assertion()],
	['TypeError', /^exceptions must derive from BaseException/, () => m.pyerr_raise_text()],
	['ValueError', /^range\(\) arg 3 must not be zero/, () => m.pyerr_range_zero()],
	['ValueError', /^empty range (?:in|for) rand/, () => m.pyerr_randint()],
	// Texts.
	['TypeError', /^sequence item (\d+): expected str instance, (.+?) found/, (index, type) => m.pyerr_join_item({ index, kind: kindOf(type) })],
	['TypeError', /^can only join an iterable/, () => m.pyerr_join_iterable()],
	['ValueError', /^Unknown format code '(.+?)' for object of type '(.+?)'/, (code, type) => m.pyerr_format_code({ code, kind: kindOf(type) })],
	['TypeError', /^%(\w) format: a (?:real number|integer) is required, not (.+)/, (code, type) => m.pyerr_format_code({ code: `%${code}`, kind: kindOf(type) })],
	['TypeError', /^not enough arguments for format string/, () => m.pyerr_format_few()],
	['TypeError', /^not all arguments converted during string formatting/, () => m.pyerr_format_many()],
	['TypeError', /^ord\(\) expected/, () => m.pyerr_ord()],
	// Modules and files.
	['ModuleNotFoundError', /^No module named '(.+?)'/, (name) => m.pyerr_module({ name })],
	['ImportError', /^cannot import name '(.+?)' from '(.+?)'/, (name, module) => m.pyerr_import_name({ name, module })],
	['FileNotFoundError', /^\[Errno \d+\] No such file or directory: '(.+?)'/, (path) => m.pyerr_file_missing({ name: fileOf(path) })],
	['FileNotFoundError', /^No file '(.+?)' found/, (path) => m.pyerr_file_missing({ name: fileOf(path) })],
	['TclError', /^couldn't open "(.+?)": no such file/, (path) => m.pyerr_file_missing({ name: fileOf(path) })],
	['IsADirectoryError', /^\[Errno \d+\] Is a directory: '(.+?)'/, (path) => m.pyerr_is_directory({ name: fileOf(path) })],
	['UnsupportedOperation', /^not writable/, () => m.pyerr_not_writable()],
	['UnsupportedOperation', /^not readable/, () => m.pyerr_not_readable()],
	['ValueError', /^I\/O operation on closed file/, () => m.pyerr_closed_file()],
	['EOFError', /^EOF when reading a line/, () => m.pyerr_end_of_input()],
	['TclError', /^unknown color name "(.*?)"/, (name) => m.pyerr_color({ name })],
	['TurtleGraphicsError', /^bad color string: (.+)/, (name) => m.pyerr_color({ name })],
	// What Python does not understand.
	['SyntaxError', /^'(.)' was never closed/, (bracket) => m.pyerr_never_closed({ bracket })],
	['SyntaxError', /^unmatched '(.)'/, (bracket) => m.pyerr_unmatched({ bracket })],
	['SyntaxError', /^closing parenthesis '(.)' does not match opening parenthesis '(.)'/, (closing, opening) => m.pyerr_bracket_wrong({ closing, opening })],
	['SyntaxError', /^unterminated (?:triple-quoted )?(?:f-)?string literal/, () => m.pyerr_string_open()],
	['SyntaxError', /^Missing parentheses in call to '(.+?)'/, (name) => m.pyerr_print({ name })],
	['SyntaxError', /^cannot assign to (True|False|None|__debug__)/, (name) => m.pyerr_assign_word({ name })],
	['SyntaxError', /Maybe you meant '==' or ':=' instead of '='|^expression cannot contain assignment/, () => m.pyerr_equals()],
	['SyntaxError', /^cannot assign to |^'.+' is an illegal expression for augmented assignment/, () => m.pyerr_assign()],
	['SyntaxError', /^expected ':'/, () => m.pyerr_colon()],
	['SyntaxError', /^expected '(.+?)'$/, (what) => m.pyerr_expected({ what })],
	['SyntaxError', /^expected 'except' or 'finally' block/, () => m.pyerr_except()],
	['SyntaxError', /^expected 'else' after 'if' expression/, () => m.pyerr_else_value()],
	['SyntaxError', /^'(return|yield|yield from)' outside function/, (word) => m.pyerr_outside_function({ word })],
	['SyntaxError', /^'(break|continue)' (?:outside|not properly in) loop/, (word) => m.pyerr_outside_loop({ word })],
	['SyntaxError', /^'await' outside/, () => m.pyerr_await()],
	['SyntaxError', /^duplicate (?:argument|parameter) '(.+?)'/, (name) => m.pyerr_duplicate({ name })],
	['SyntaxError', /^keyword argument repeated: (.+)/, (argument) => m.pyerr_keyword_twice({ argument })],
	['SyntaxError', /^parameter without a default follows/, () => m.pyerr_default_order()],
	['SyntaxError', /^positional argument follows/, () => m.pyerr_argument_order()],
	['SyntaxError', /Perhaps you forgot a comma/, () => m.pyerr_comma()],
	['SyntaxError', /Is this intended to be part of the string/, () => m.pyerr_quote_inside()],
	['SyntaxError', /^expression expected after dictionary key/, () => m.pyerr_dict_value()],
	['SyntaxError', /^':' expected after dictionary key/, () => m.pyerr_dict_colon()],
	['SyntaxError', /^leading zeros in decimal integer/, () => m.pyerr_leading_zero()],
	['SyntaxError', /^invalid (?:decimal|hexadecimal|octal|binary|imaginary) literal/, () => m.pyerr_number_name()],
	['SyntaxError', /^invalid character '(.+?)'/, (character) => (/[“”„‟‘’‚«»´]/.test(character) ? m.pyerr_character_quote : /[–—−]/.test(character) ? m.pyerr_character_minus : m.pyerr_character)({ character })],
	['SyntaxError', /^invalid non-printable character/, () => m.pyerr_character_hidden()],
	['SyntaxError', /^Expected one or more names after 'import'/, () => m.pyerr_import_what()],
	['SyntaxError', /^f-string: (?:valid expression required|empty expression)/, () => m.pyerr_fstring_empty()],
	['SyntaxError', /^f-string: expecting '}'/, () => m.pyerr_fstring_open()],
	['SyntaxError', /^f-string: single/, () => m.pyerr_fstring_single()],
	['SyntaxError', /^name '(.+?)' is (?:assigned to before|used prior to) global/, (name) => m.pyerr_global_late({ name })],
	['SyntaxError', /^name '(.+?)' is parameter and global/, (name) => m.pyerr_global_parameter({ name })],
	['SyntaxError', /^\(unicode error\)/, () => m.pyerr_escape()],
	['SyntaxError', /^unexpected character after line continuation/, () => m.pyerr_backslash()],
	['IndentationError', /^expected an indented block after (?:'(.+?)' statement|(.+? definition)) on line (\d+)/, (word, definition, line) => m.pyerr_block({ word: word ?? blocks[definition] ?? definition, line })],
	['IndentationError', /^unexpected indent/, () => m.pyerr_indent()],
	['IndentationError', /^unindent does not match/, () => m.pyerr_unindent()],
	['TabError', /^/, () => m.pyerr_tabs()]
];

const limited = (limit: string | undefined, count: string) => (limit ? (limit.startsWith('at least') ? m.pyerr_at_least({ count }) : m.pyerr_at_most({ count })) : count);

const keywords = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '));
const wrong: [string, string][] = [
	['===', '=='],
	['!==', '!='],
	['&&', 'and'],
	['||', 'or'],
	['=>', '>='],
	['=<', '<='],
	['<>', '!=']
];

/** Python only says "invalid syntax". Often one can tell more from what stands there. */
function unclear({ text, column, end }: Spot): string {
	const at = Math.max(0, column - 1);
	const token = text.slice(at, end > column ? end - 1 : undefined).trim();
	const before = text.slice(0, at).trim();
	for (const [sign, right] of wrong) {
		const place = text.indexOf(sign, Math.max(0, at - sign.length + 1));
		if (place >= 0 && place <= at) return m.pyerr_instead({ wrong: sign, right });
	}
	const twice = /(\+\+|--)$/.exec(before);
	if (twice) return m.pyerr_increment({ wrong: twice[1], right: `${twice[1][0]}= 1` });
	if (token.startsWith('!')) return m.pyerr_instead({ wrong: '!', right: 'not' });
	if (!token && /^\w+:$/.test(before)) return m.pyerr_typo();
	if (!token || token.startsWith('#')) return m.pyerr_unfinished();
	if (!before && /^(else|elif|except|finally)$/.test(token)) return m.pyerr_lonely({ word: token });
	if (token === '=' && keywords.has(before)) return m.pyerr_reserved({ word: before });
	if (keywords.has(token) && /(^|\s)(def|class|for|as|import)$/.test(before)) return m.pyerr_reserved({ word: token });
	if (token === '{') return m.pyerr_braces();
	if (/(^|\W)new$/.test(before)) return m.pyerr_new();
	if (/^(int|float|double|String|str|char|bool|boolean|var|let|const)$/.test(before) && /^\w/.test(token)) return m.pyerr_typed({ word: before });
	if (/^for\s+\w+$/.test(before)) return m.pyerr_in();
	if (token === ':' && before.split('(').length > before.split(')').length) return m.pyerr_bracket_before();
	return m.pyerr_unexpected({ token });
}

/** message: "NameError: name 'x' is not defined", as Python says it. What is not known stays so. */
export function explainMistake(message: string, spot: Spot): string {
	const [, path, rest = ''] = /^([\w.]+)(?:: ([\s\S]*))?$/.exec(message) ?? [];
	if (!path) return message;
	const type = path.slice(path.lastIndexOf('.') + 1);
	const suggested = /[.,;]? Did you mean:? '([^']+)'\??$/.exec(rest);
	const said = suggested ? rest.slice(0, suggested.index) : rest;
	let text = '';
	if (type === 'SyntaxError' && said === 'invalid syntax') text = suggested ? m.pyerr_typo() : unclear(spot);
	else if (type === 'SyntaxError' && said === "expected ':'" && /(^|\s)else\s*$/.test(spot.text.slice(0, spot.column - 1)) && /^if\b/.test(spot.text.slice(spot.column - 1))) text = m.pyerr_elif();
	else if (type === 'SyntaxError' && said.startsWith('cannot assign to ') && /^\s*(if|elif|while|assert)\b/.test(spot.text)) text = m.pyerr_equals();
	else {
		for (const [wanted, pattern, explain] of rules) {
			if (wanted && wanted !== type) continue;
			const found = pattern.exec(said);
			if (!found) continue;
			// Python knows better what is meant than a hint for all cases.
			text = suggested && type === 'NameError' ? m.pyerr_name({ name: found[1] }) : explain(...found.slice(1));
			break;
		}
	}
	if (!text) return message;
	if (suggested) text = m.pyerr_meant({ text, name: suggested[1] });
	return `${text} (${type})`;
}
