/** The scorekeeper name is a device preference, not game data or a capability token. */
export const operatorNameStorageKey = 'qbsheet.operator-name.v1';

/** Written by earlier versions, which opened with a question about the name. Only cleared now. */
export const operatorNameAskedStorageKey = 'qbsheet.operator-name-asked.v1';

function storage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readOperatorName(): string {
  try {
    return storage()?.getItem(operatorNameStorageKey)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function writeOperatorName(value: string): boolean {
  const target = storage();
  if (!target) return false;
  try {
    const name = value.trim();
    if (name === '') target.removeItem(operatorNameStorageKey);
    else target.setItem(operatorNameStorageKey, name);
    return true;
  } catch {
    return false;
  }
}

/**
 * Return the operator identity to the state of a device that has never been asked.
 *
 * Both keys are deliberately named here. This is a narrow preference reset, not a prefix scan, and
 * it must not grow into a way to clear games, connection capabilities, or any other device data.
 */
export function clearOperatorIdentity(target: Pick<Storage, 'removeItem'> | null = storage()): boolean {
  if (!target) return false;
  let cleared = true;
  for (const key of [operatorNameStorageKey, operatorNameAskedStorageKey]) {
    try {
      target.removeItem(key);
    } catch {
      cleared = false;
    }
  }
  return cleared;
}
