import { FormField } from "@/components/form-field";
import { NamedSelect } from "@/components/named-select";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { legalStateOptions, topicOptions } from "@/lib/console-labels";
import type { ListFilters } from "@/lib/claim-list";

export function ClaimFilters({
  action,
  filters,
  search = false,
}: {
  action: string;
  filters: ListFilters;
  search?: boolean;
}) {
  const field = action.replace(/^\//, "").replace(/[^a-z]+/gi, "-") || "filters";
  const topics = topicOptions(filters.topic);
  return (
    <Card>
      <CardContent>
        <form action={action} method="get" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <input type="hidden" name="sort" value={filters.sort} />
          <input type="hidden" name="dir" value={filters.dir} />
          {search ? (
            <div className="sm:col-span-2 lg:col-span-3">
              <FormField label="Search" htmlFor={`${field}-q`}>
                <Input
                  id={`${field}-q`}
                  type="search"
                  name="q"
                  defaultValue={filters.q}
                  placeholder="Entity, title, or source"
                  autoComplete="off"
                />
              </FormField>
            </div>
          ) : null}
          <FormField label="Created" htmlFor={`${field}-created`}>
            <Input
              id={`${field}-created`}
              type="date"
              name="created"
              defaultValue={filters.created}
            />
          </FormField>
          <FormField label="Last verified" htmlFor={`${field}-verified`}>
            <Input
              id={`${field}-verified`}
              type="date"
              name="verified"
              defaultValue={filters.verified}
            />
          </FormField>
          <FormField label="Legal state" htmlFor={`${field}-legal`}>
            <NamedSelect
              id={`${field}-legal`}
              name="legal"
              defaultValue={filters.legal}
              emptyLabel="Any"
              options={legalStateOptions()}
            />
          </FormField>
          <FormField label="Relation" htmlFor={`${field}-relation`}>
            <Input
              id={`${field}-relation`}
              type="text"
              name="relation"
              defaultValue={filters.relation}
            />
          </FormField>
          <FormField label="Weekly topic" htmlFor={`${field}-topic`}>
            <NamedSelect
              id={`${field}-topic`}
              name="topic"
              defaultValue={filters.topic}
              emptyLabel="Any"
              options={topics}
            />
          </FormField>
          <div className="flex items-end gap-2">
            <Button type="submit">Filter</Button>
            <Button nativeButton={false} variant="outline" render={<a href={action} />}>
              Clear
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
