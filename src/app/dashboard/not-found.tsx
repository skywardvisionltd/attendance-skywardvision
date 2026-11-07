import { FileQuestion } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { PageContainer, PageHeader } from "@/components/ui/page";

export default function DashboardNotFound() {
  return (
    <PageContainer>
      <PageHeader
        breadcrumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Not found" }]}
        description="The record or screen you asked for is not available."
        title="Page not found"
      />
      <EmptyState
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <ButtonLink href="/dashboard/employees">View employees</ButtonLink>
            <ButtonLink href="/dashboard" variant="secondary">
              Back to overview
            </ButtonLink>
          </div>
        }
        body="It may have been removed, or the link may point at an older address. Nothing else in the portal changed."
        icon={FileQuestion}
        title="Nothing lives at this address"
      />
    </PageContainer>
  );
}
