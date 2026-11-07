import { SkeletonBlock } from "@/components/ui/states";

/** Covers a dashboard navigation before its server data arrives; the shell is already painted. */
export default function DashboardLoading() {
  return (
    <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-5 px-4 py-6 sm:gap-6 sm:px-6 sm:py-8 lg:px-8">
      <div className="flex flex-col gap-2">
        <SkeletonBlock className="h-7 w-44" />
        <SkeletonBlock className="h-4 w-72" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <SkeletonBlock className="h-28 rounded-[12px]" key={index} />
        ))}
      </div>
      <SkeletonBlock className="h-72 rounded-[12px]" />
    </div>
  );
}
