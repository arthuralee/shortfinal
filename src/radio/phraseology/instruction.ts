// Input is the normalized speech left after identifying the station and
// addressee. Keep the entire operational clause, including unknown words.
const affirmative = '(?:affirm(?:ative)?|yes|that(?: s| is) correct|correct)';
const confirmation = new RegExp('^' + affirmative + '$');
const opening = new RegExp(
  '^(?:' +
    affirmative +
    '|yeah|roger|okay|ok|understood|appreciate it|thank you|thanks|go ahead and|you can|you may|please|um|uh) ',
);

export function operationalInstruction(words: string) {
  let rest = words;
  for (let match = opening.exec(rest); match; match = opening.exec(rest))
    rest = rest.slice(match[0].length);
  return rest.replace(/ (?:now|please)$/, '');
}

export function isConfirmation(words: string) {
  return confirmation.test(words);
}
