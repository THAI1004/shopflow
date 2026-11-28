export function createParcelFeedback(env?:any,onIssue?:(message:string)=>void):{prime:()=>Promise<void>;success:()=>void;speak:(text:string)=>boolean;close:()=>void};
