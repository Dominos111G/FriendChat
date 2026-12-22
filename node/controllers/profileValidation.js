// Validates an ISO birthday and returns the account age when it is eligible.
export function validateBirthday(birthdayValue) {
  if (typeof birthdayValue !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(birthdayValue)) {
    return { valid: false, message: 'Invalid birthday format.' };
  }

  const [year, month, day] = birthdayValue.split('-').map(Number);
  const birthday = new Date(Date.UTC(year, month - 1, day));
  if (birthday.getUTCFullYear() !== year ||
      birthday.getUTCMonth() !== month - 1 ||
      birthday.getUTCDate() !== day) {
    return { valid: false, message: 'Invalid birthday format.' };
  }

  const today = new Date();
  let age = today.getUTCFullYear() - year;
  if (today.getUTCMonth() < month - 1 ||
      (today.getUTCMonth() === month - 1 && today.getUTCDate() < day)) {
    age--;
  }
  if (age < 18 || age > 120) {
    return { valid: false, message: 'Age must be between 18 and 120.' };
  }
  return { valid: true, age };
}
