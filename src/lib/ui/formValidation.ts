import type { ZodSchema } from "zod";

export type FieldErrors<T extends string = string> = Partial<Record<T, string>>;

/**
 * Validates form values against a Zod schema and maps issues to exact field keys
 * for inline error placement.
 */
export function validateFieldsWithZod<TValues extends Record<string, unknown>>(
  schema: ZodSchema<TValues>,
  values: unknown
): {
  success: boolean;
  data?: TValues;
  fieldErrors: FieldErrors<Extract<keyof TValues, string>>;
} {
  const result = schema.safeParse(values);
  if (result.success) {
    return {
      success: true,
      data: result.data,
      fieldErrors: {},
    };
  }

  const fieldErrors: FieldErrors<Extract<keyof TValues, string>> = {};
  for (const issue of result.error.issues) {
    const fieldKey = issue.path[0];
    if (typeof fieldKey === "string" && !fieldErrors[fieldKey as Extract<keyof TValues, string>]) {
      fieldErrors[fieldKey as Extract<keyof TValues, string>] = issue.message;
    }
  }

  return {
    success: false,
    fieldErrors,
  };
}

/**
 * Focuses the first invalid input element matching a field name in the current form.
 */
export function focusFirstInvalidField(fieldErrors: FieldErrors): void {
  if (typeof document === "undefined") return;
  const firstKey = Object.keys(fieldErrors).find((k) => Boolean(fieldErrors[k]));
  if (!firstKey) return;
  const el = document.querySelector<HTMLElement>(
    `[name="${CSS.escape(firstKey)}"], [id="${CSS.escape(firstKey)}"]`
  );
  el?.focus();
}
