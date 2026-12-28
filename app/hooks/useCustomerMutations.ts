import { useCallback, useState } from "react";
import { customersCreate, customersUpdate } from "~/lib/api/generated/customers/customers";
import { apiErrorMessage, throwOnError } from "~/lib/api/api-error";
import type { KippoCustomerRequest } from "~/lib/api/generated/models";

// Create/update mutations for KippoCustomer, mirroring the admin's customer add/change
// (kippo#42). Each call refreshes the list and reports a Japanese error on failure.
export type CustomerMutations = {
  isSaving: boolean;
  createCustomer: (payload: KippoCustomerRequest) => Promise<boolean>;
  updateCustomer: (id: string, payload: KippoCustomerRequest) => Promise<boolean>;
};

function useWrap(refresh: () => Promise<void>, setHookError: (err: string) => void) {
  const [isSaving, setIsSaving] = useState(false);
  const wrap = useCallback(
    async <T>(operation: () => Promise<T>, errorMessage: string): Promise<boolean> => {
      setIsSaving(true);
      setHookError("");
      try {
        await operation();
        await refresh();
        return true;
      } catch (error) {
        setHookError(apiErrorMessage(error) ?? errorMessage);
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [refresh, setHookError],
  );
  return { isSaving, wrap };
}

export function useCustomerMutations(
  refresh: () => Promise<void>,
  setHookError: (err: string) => void,
): CustomerMutations {
  const { isSaving, wrap } = useWrap(refresh, setHookError);

  const createCustomer = useCallback(
    (payload: KippoCustomerRequest) =>
      wrap(async () => throwOnError(await customersCreate(payload)), "顧客の作成に失敗しました"),
    [wrap],
  );

  const updateCustomer = useCallback(
    (id: string, payload: KippoCustomerRequest) =>
      wrap(
        async () => throwOnError(await customersUpdate(id, payload)),
        "顧客の更新に失敗しました",
      ),
    [wrap],
  );

  return { isSaving, createCustomer, updateCustomer };
}
