import { handleShorten } from "@/lib/shorten-handler";

export function POST(request: Request) {
  return handleShorten(request, true);
}
