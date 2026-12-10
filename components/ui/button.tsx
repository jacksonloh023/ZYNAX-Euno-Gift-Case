import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "@/lib/utils";
const buttonVariants=cva("button",{variants:{variant:{default:"button-primary",destructive:"button-danger",outline:"button-outline",secondary:"button-secondary",ghost:"button-ghost",link:"button-link"},size:{default:"button-normal",xs:"button-small",sm:"button-small",lg:"button-large",icon:"button-icon","icon-xs":"button-icon","icon-sm":"button-icon","icon-lg":"button-icon"}},defaultVariants:{variant:"default",size:"default"}});
function Button({className,variant="default",size="default",asChild=false,type="button",...props}:React.ComponentProps<"button">&VariantProps<typeof buttonVariants>&{asChild?:boolean}){const Comp=asChild?Slot.Root:"button";return <Comp type={asChild?undefined:type} data-variant={variant} className={cn(buttonVariants({variant,size,className}))} {...props}/>}
export{Button,buttonVariants};
