/**
 * The bucket an employee lands in when they have no department — including right after their
 * department is deleted, which never removes the person. `employees.department_id` is nullable and
 * `ON DELETE SET NULL`, so "Untitled" is a display concept for `null`, not a row in
 * `departments`. One string here because the reports screen counts this bucket by name.
 */
export const UNTITLED_DEPARTMENT = "Untitled";
