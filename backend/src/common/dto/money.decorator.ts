import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { Matches } from 'class-validator';

/** Accepts a number or numeric string with ≤ 2 decimals and normalises it to a string (Decimal-safe). */
export const IsMoney = (opts: { allowNull?: boolean } = {}) =>
  applyDecorators(
    Transform(({ value }) => {
      if (value === null && opts.allowNull) return null;
      if (value === undefined || value === '') return value === '' && opts.allowNull ? null : value;
      return typeof value === 'number' ? value.toString() : String(value).trim();
    }),
    Matches(/^\d{1,10}(\.\d{1,2})?$/, {
      message: ({ property }) => `${property} must be a non-negative amount with at most 2 decimals`,
    }),
  );
