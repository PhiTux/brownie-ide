// What the page tells the recorder of the JVM while a program runs: where the
// user has put points, and how far to go on. See Recorder.java in web/jvm.

/** Begins what the program does not get as input. */
const COMMAND = '\0debugger\n';

/** live: whether the program waits at the points, or at once if there are none. Otherwise they only say where to begin. */
export function pointsCommand(points: Map<string, Iterable<number>>, live: boolean): string {
	const all = [...points].flatMap(([file, lines]) => [...lines].map((line) => `${file}:${line}`));
	return `${COMMAND}points\n${[live ? 1 : 0, ...all].join('\n')}`;
}

/** To the next line at which no more methods than these are active, or to the next point. */
export const goCommand = (depth: number) => `${COMMAND}go\n${Math.min(depth, 2 ** 31 - 1)}`;
