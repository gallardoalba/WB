import { Suspense } from "react";
import type { Metadata } from "next";

import { AppSkeleton } from "@/components/app-skeleton";
import { renderAppView, type AppViewPageProps } from "../app-view";

export const instant = false;

export const metadata: Metadata = {
  robots: { index: false, follow: true },
};

export default function Page({ searchParams }: AppViewPageProps) {
  return (
    <Suspense fallback={<AppSkeleton rows={4} />}>
      <DiscoverView params={searchParams} />
    </Suspense>
  );
}

/**
 * La vista se resuelve dentro de la frontera de `Suspense`: así el armazón
 * puede prerenderizarse mientras la sesión y el catálogo llegan en la petición.
 */
async function DiscoverView({ params }: { params: AppViewPageProps["searchParams"] }) {
  return renderAppView("discover", await params, "/descubrir");
}
