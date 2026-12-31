import {formatDate} from 'date-fns';

import type {ExpensePayload, IncomePayload} from '@/types';

export type AddNewForm = {
  description: string;
  date: Date;
  price: string[];
  category?: string;
};

export type SplitItem = {
  price: string;
  category: string;
  description: string;
};

type ExpenseCategory = {
  id: number;
  name: string;
};

export const initFormState = (date = new Date(), categories: any[] = []) => ({
  description: '',
  date,
  price: ['', ''],
  category: categories[0]?.name ?? '',
});

export const initSplitItem = (): SplitItem => ({
  price: '',
  category: '',
  description: '',
});

export const initializeSplitItems = (
  price: string,
  category: string,
): SplitItem[] => {
  const totalPrice = parseFloat(price);
  const halfPrice = (totalPrice / 2).toString();

  return [
    {price: halfPrice, category, description: ''},
    {price: halfPrice, category: '', description: ''},
  ];
};

export const MAX_INCOME_DESCRIPTION_LENGTH = 200;

export const isIncomeDescriptionTooLong = (type: string, description: string) =>
  type === 'income' &&
  description.trim().length > MAX_INCOME_DESCRIPTION_LENGTH;

export const validateAddNewForm = ({
  form,
  isSplit,
  splitItems,
  type,
}: {
  form: AddNewForm;
  isSplit: boolean;
  splitItems: SplitItem[];
  type: string;
}) => {
  if (isIncomeDescriptionTooLong(type, form.description)) return false;

  if (isSplit && type === 'expense') {
    const hasValidItems = splitItems.every(item => item.price && item.category);
    const totalSplitPrice = splitItems.reduce(
      (sum, item) => sum + (+item.price || 0),
      0,
    );
    const remainingAmount = (+form.price[0] || 0) - totalSplitPrice;
    return hasValidItems && remainingAmount === 0;
  }

  return Boolean(form.price[0] && (type === 'expense' || form.category));
};

const categoryIdFor = (categories: ExpenseCategory[], category?: string) =>
  category ? categories.find(item => item.name === category)?.id : undefined;

export const createExpensePayload = ({
  categories,
  form,
  hasVacationTag,
  id,
}: {
  categories: ExpenseCategory[];
  form: AddNewForm;
  hasVacationTag: boolean;
  id: string;
}): ExpensePayload => {
  const categoryId = categoryIdFor(categories, form.category);
  return {
    ...(id ? {id: +id} : {}),
    ...(form.description ? {description: form.description} : {}),
    date: formatDate(form.date, 'yyyy-MM-dd'),
    price: +form.price[0],
    ...(categoryId === undefined
      ? id
        ? {categoryId: null}
        : {}
      : {categoryId}),
    tags: hasVacationTag ? ['urlop'] : [],
  };
};

export const createIncomePayload = ({
  form,
  id,
  vat = 0,
}: {
  form: AddNewForm;
  id: string;
  vat?: number;
}): IncomePayload => {
  const description = form.description.trim();
  return {
    ...(id ? {id: +id} : {}),
    date: formatDate(form.date, 'yyyy-MM-dd'),
    price: +form.price[0],
    source: form.category ?? '',
    // An explicit null clears the old description on PATCH.
    ...(description || id ? {description: description || null} : {}),
    vat,
  };
};

export const createSplitExpensePayloads = ({
  categories,
  date,
  hasVacationTag,
  splitItems,
}: {
  categories: ExpenseCategory[];
  date: Date;
  hasVacationTag: boolean;
  splitItems: SplitItem[];
}) =>
  splitItems.map(item => {
    const dataToSave: {
      id: string;
      date: string;
      price: number;
      categoryId?: number;
      description?: string;
      tags: string[];
    } = {
      id: '',
      date: formatDate(date, 'yyyy-MM-dd'),
      price: +item.price,
      tags: hasVacationTag ? ['urlop'] : [],
    };
    const categoryId = categoryIdFor(categories, item.category);
    if (categoryId !== undefined) dataToSave.categoryId = categoryId;
    if (item.description) dataToSave.description = item.description;
    return dataToSave;
  });
