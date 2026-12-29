import { useApiQuery } from "~/hooks/useApiQuery";
import { throwOnError } from "~/lib/api/api-error";
import { organizationsList } from "~/lib/api/generated/organizations/organizations";

/**
 * Tells a signed-in user without an organization what to do next. Asks kippo only while `enabled`:
 * the page passes true when it found no projects, so other users pay no extra request.
 */
export function NoOrganizationNotice({ enabled }: { enabled: boolean }) {
  const { data: organizations } = useApiQuery(
    // the endpoint returns { organizations: [...] }; the schema types it as paginated
    async () =>
      (throwOnError(await organizationsList()).data as unknown as { organizations: unknown[] })
        .organizations,
    [],
    { enabled },
  );
  if (!organizations || organizations.length > 0) return null;
  return (
    <div role="status" className="rounded-md bg-yellow-50 p-4 text-sm text-yellow-800">
      <p className="font-medium">まだ組織に所属していません。</p>
      <p className="mt-1">
        組織の管理者に招待を依頼してください。招待された場合は、招待を受けたメールアドレスの Google
        アカウントでサインインし直してください。
      </p>
    </div>
  );
}
