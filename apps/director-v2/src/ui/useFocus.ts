import { useEffect, useRef } from 'react';

/** Put the cursor in a field when it appears, for a form someone has just opened in order to type. */
export function useFocus<T extends HTMLInputElement | HTMLTextAreaElement>() {
  const field = useRef<T>(null);
  useEffect(() => field.current?.focus(), []);
  return field;
}
