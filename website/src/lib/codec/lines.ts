const CR = 13;
const SPACE = 32;

/**
 * A code's lines, each without the blanks and '\r' that end it. The blanks are counted back
 * from the end: /[\r ]+$/ tries every run of blanks in a line from each place in it, so one
 * long line of them cost its length squared, on every page that showed the code.
 */
export function linesOf(text: string): string[] {
  return text.split("\n").map((line) => {
    let end = line.length;
    while (end > 0 && (line.charCodeAt(end - 1) === SPACE || line.charCodeAt(end - 1) === CR)) end -= 1;
    return line.slice(0, end);
  });
}
