import type {
  CustomersListParams,
  KippoCustomer,
  KippoProject,
  KippoProjectSummary,
  MonthlyAssignmentsListParams,
  ProjectBusinessRequirement,
  ProjectMonthlyAssignment,
  ProjectProblemDefinition,
  ProjectsListParams,
  ProjectsSummaryListParams,
  ProjectsWeeklyeffortListParams,
  ProjectTechnicalRequirement,
  ProjectTechnicalRequirementCategory,
  ProjectWeeklyEffort,
  RequirementsTechnicalRequirementsListParams,
  RequirementsTechnicalRequirementCategoriesListParams,
  RequirementsBusinessRequirementsListParams,
  RequirementsProblemDefinitionsListParams,
} from "./generated/models";
import { customersList } from "./generated/customers/customers";
import { monthlyAssignmentsList } from "./generated/monthly-assignments/monthly-assignments";
import {
  projectsList,
  projectsSummaryList,
  projectsWeeklyeffortList,
} from "./generated/projects/projects";
import {
  requirementsBusinessRequirementsList,
  requirementsProblemDefinitionsList,
  requirementsTechnicalRequirementCategoriesList,
  requirementsTechnicalRequirementsList,
} from "./generated/requirements/requirements";
import { throwOnError } from "./api-error";

const FETCH_ALL_CONCURRENCY = 5;
// The API caps page_size at 200 (kippo: commons.pagination.CustomPageNumberPagination).
const MAX_PAGE_SIZE = 200;

type PageResponse<T> = {
  status: number;
  data?: { count?: number; results?: T[] };
};

async function fetchAllPaginated<T, P extends { page?: number }>(
  fetchPage: (params: P) => Promise<PageResponse<T>>,
  params: P,
): Promise<T[]> {
  const first = await fetchPage({ ...params, page: 1 });
  if (first.status !== 200 || !first.data?.results) return [];

  const firstResults = first.data.results;
  const count = first.data.count ?? firstResults.length;
  const pageSize = firstResults.length;
  if (!pageSize || count <= pageSize) return firstResults;

  const totalPages = Math.ceil(count / pageSize);
  const remainingPages = Array.from({ length: totalPages - 1 }, (_, i) => i + 2);

  const results: T[][] = new Array(remainingPages.length);
  let cursor = 0;
  const workerCount = Math.min(FETCH_ALL_CONCURRENCY, remainingPages.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < remainingPages.length) {
      const idx = cursor++;
      const page = remainingPages[idx];
      const res = await fetchPage({ ...params, page });
      results[idx] = res.status === 200 && res.data?.results ? res.data.results : [];
    }
  });
  await Promise.all(workers);

  return [...firstResults, ...results.flat()];
}

export function fetchAllProjects(
  params?: Omit<ProjectsListParams, "page">,
): Promise<KippoProject[]> {
  return fetchAllPaginated(projectsList, { ...params } as ProjectsListParams);
}

/** The slim picker list (GET /api/projects/summary/, kippo#89). */
export function fetchAllProjectSummaries(
  params?: Omit<ProjectsSummaryListParams, "page">,
): Promise<KippoProjectSummary[]> {
  return fetchAllPaginated(projectsSummaryList, { ...params } as ProjectsSummaryListParams);
}

export function fetchAllMonthlyAssignments(
  params: Omit<MonthlyAssignmentsListParams, "page">,
): Promise<ProjectMonthlyAssignment[]> {
  return fetchAllPaginated(monthlyAssignmentsList, { ...params } as MonthlyAssignmentsListParams);
}

export function fetchAllCustomers(
  params?: Omit<CustomersListParams, "page">,
): Promise<KippoCustomer[]> {
  return fetchAllPaginated(customersList, { ...params } as CustomersListParams);
}

export function fetchAllWeeklyEfforts(
  params: Omit<ProjectsWeeklyeffortListParams, "page">,
): Promise<ProjectWeeklyEffort[]> {
  return fetchAllPaginated(projectsWeeklyeffortList, {
    ...params,
  } as ProjectsWeeklyeffortListParams);
}

// A project's requirement lists. They are added up into the estimate, so a page that fails to load
// throws instead of being left out.

export function fetchAllTechnicalRequirements(
  project: string,
): Promise<ProjectTechnicalRequirement[]> {
  return fetchAllPaginated(
    (params: RequirementsTechnicalRequirementsListParams) =>
      requirementsTechnicalRequirementsList(params).then(throwOnError),
    { project, page_size: MAX_PAGE_SIZE },
  );
}

export function fetchAllTechnicalRequirementCategories(
  project: string,
): Promise<ProjectTechnicalRequirementCategory[]> {
  return fetchAllPaginated(
    (params: RequirementsTechnicalRequirementCategoriesListParams) =>
      requirementsTechnicalRequirementCategoriesList(params).then(throwOnError),
    { project, page_size: MAX_PAGE_SIZE },
  );
}

export function fetchAllBusinessRequirements(
  project: string,
): Promise<ProjectBusinessRequirement[]> {
  return fetchAllPaginated(
    (params: RequirementsBusinessRequirementsListParams) =>
      requirementsBusinessRequirementsList(params).then(throwOnError),
    { project, page_size: MAX_PAGE_SIZE },
  );
}

export function fetchAllProblemDefinitions(project: string): Promise<ProjectProblemDefinition[]> {
  return fetchAllPaginated(
    (params: RequirementsProblemDefinitionsListParams) =>
      requirementsProblemDefinitionsList(params).then(throwOnError),
    { project, page_size: MAX_PAGE_SIZE },
  );
}
