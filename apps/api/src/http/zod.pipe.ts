import { type PipeTransform } from "@nestjs/common";
import type { z } from "zod";
import { fieldErrorsFrom, ValidationProblem } from "./problem.js";

/** Validates body, query or params with a contracts schema; failures become RFC 9457 `422`. */
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const parsed = this.schema.safeParse(value);
    if (!parsed.success) throw new ValidationProblem(fieldErrorsFrom(parsed.error));
    return parsed.data;
  }
}

export function zodPipe<T extends z.ZodType>(schema: T): ZodPipe<T> {
  return new ZodPipe(schema);
}
