import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const continentsPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../includes/continents.json'
);
const continents = JSON.parse(readFileSync(continentsPath, 'utf8'));

export const europeanCountries = continents.europe;

export function isEuropeanCountry(country) {
  return europeanCountries.includes(country);
}
