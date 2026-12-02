/** Node-only same-origin gateway. Raw wire-target rejection remains an ingress acceptance gate. */
import { handleDemoGateway } from "@/features/demo/serverGateway";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const revalidate=0;

const handle=(request:Request)=>handleDemoGateway(request,{env:process.env});
export const GET=handle;
export const POST=handle;
export const PUT=handle;
export const PATCH=handle;
export const DELETE=handle;
export const HEAD=handle;
export const OPTIONS=handle;
