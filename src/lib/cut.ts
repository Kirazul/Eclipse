/** The first `max` of a text's characters, never half of one: an emoji cut in two is refused by the database. */
export const cutTo = (text: string, max: number) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
