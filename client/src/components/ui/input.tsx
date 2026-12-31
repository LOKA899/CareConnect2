import * as React from "react"
import { useTranslation } from "react-i18next"
import { CalendarIcon, X } from "lucide-react"

import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { IranianCalendar } from "@/components/ui/iranian-calendar"
import {
  formatIranianYmd,
  isIranianLocale,
  parseYmdLocal,
  toGregorianYmd,
} from "@/lib/iranian-calendar"

const INPUT_BASE_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"

const IranianDateInput = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  (
    {
      className,
      value,
      defaultValue,
      onChange,
      onBlur,
      name,
      id,
      min,
      max,
      disabled,
      required,
      placeholder,
      "aria-label": ariaLabel,
      "aria-describedby": ariaDescribedBy,
      "aria-invalid": ariaInvalid,
      ...rest
    },
    ref
  ) => {
    const [open, setOpen] = React.useState(false)
    const isControlled = value !== undefined
    const [internalVal, setInternalVal] = React.useState<string>(() =>
      typeof defaultValue === "string" ? defaultValue : ""
    )
    const hiddenRef = React.useRef<HTMLInputElement | null>(null)

    const setMergedRef = React.useCallback(
      (node: HTMLInputElement | null) => {
        hiddenRef.current = node
        if (typeof ref === "function") ref(node)
        else if (ref) (ref as React.MutableRefObject<HTMLInputElement | null>).current = node
      },
      [ref]
    )

    const currentYmd = isControlled
      ? typeof value === "string"
        ? value
        : ""
      : internalVal

    // Sync uncontrolled value when a form library sets hiddenRef.current.value directly (e.g., reset())
    React.useEffect(() => {
      if (!isControlled && hiddenRef.current && hiddenRef.current.value !== internalVal) {
        setInternalVal(hiddenRef.current.value)
      }
    })

    const selectedDate = React.useMemo(() => parseYmdLocal(currentYmd), [currentYmd])
    const minDate = React.useMemo(
      () => parseYmdLocal(typeof min === "string" ? min : undefined),
      [min]
    )
    const maxDate = React.useMemo(
      () => parseYmdLocal(typeof max === "string" ? max : undefined),
      [max]
    )

    const emitChange = (nextYmd: string) => {
      if (!isControlled) setInternalVal(nextYmd)
      const el = hiddenRef.current
      if (el) {
        el.value = nextYmd
        const event = {
          target: el,
          currentTarget: el,
          type: "change",
        } as unknown as React.ChangeEvent<HTMLInputElement>
        onChange?.(event)
      } else {
        onChange?.({
          target: { value: nextYmd, name: name ?? "", type: "date" },
          currentTarget: { value: nextYmd, name: name ?? "", type: "date" },
          type: "change",
        } as unknown as React.ChangeEvent<HTMLInputElement>)
      }
    }

    const handleSelect = (d: Date | undefined) => {
      if (!d) return
      emitChange(toGregorianYmd(d))
      setOpen(false)
    }

    const handleClear = (e: React.MouseEvent) => {
      e.stopPropagation()
      e.preventDefault()
      emitChange("")
    }

    const handleBlur = (e: React.FocusEvent<HTMLButtonElement>) => {
      if (!onBlur) return
      const el = hiddenRef.current
      if (el) {
        onBlur({
          ...e,
          target: el,
          currentTarget: el,
          type: "blur",
        } as unknown as React.FocusEvent<HTMLInputElement>)
      } else {
        (onBlur as any)(e)
      }
    }

    const dataTestId = (rest as Record<string, unknown>)["data-testid"] as string | undefined

    return (
      <>
        <input
          type="hidden"
          ref={setMergedRef}
          name={name}
          {...(isControlled ? { value: currentYmd, readOnly: true } : { defaultValue: internalVal })}
          required={required}
        />
        <Popover open={open && !disabled} onOpenChange={(v) => !disabled && setOpen(v)}>
          <PopoverTrigger asChild>
            <button
              type="button"
              id={id}
              disabled={disabled}
              aria-label={ariaLabel}
              aria-describedby={ariaDescribedBy}
              aria-invalid={ariaInvalid}
              data-testid={dataTestId}
              dir="rtl"
              onBlur={handleBlur}
              className={cn(
                INPUT_BASE_CLASS,
                "items-center justify-between gap-2 text-start font-normal",
                !selectedDate && "text-muted-foreground",
                className
              )}
            >
              <span className="truncate">
                {selectedDate
                  ? formatIranianYmd(selectedDate)
                  : placeholder || "انتخاب تاریخ"}
              </span>
              <span className="flex items-center gap-1 shrink-0">
                {selectedDate && !required && !disabled && (
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label="پاک کردن تاریخ"
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      e.preventDefault()
                    }}
                    onClick={handleClear}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.stopPropagation()
                        e.preventDefault()
                        emitChange("")
                      }
                    }}
                    className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground hover:bg-muted"
                  >
                    <X className="h-3.5 w-3.5" />
                  </span>
                )}
                <CalendarIcon className="h-4 w-4 text-muted-foreground opacity-80" />
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <IranianCalendar
              mode="single"
              showYearSelect
              selected={selectedDate}
              onSelect={handleSelect}
              minDate={minDate}
              maxDate={maxDate}
              defaultMonth={selectedDate ?? maxDate ?? new Date()}
            />
          </PopoverContent>
        </Popover>
      </>
    )
  }
)
IranianDateInput.displayName = "IranianDateInput"

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    const { i18n } = useTranslation()
    if (type === "date" && isIranianLocale(i18n.language)) {
      return <IranianDateInput ref={ref} className={className} {...props} />
    }
    // h-9 to match icon buttons and default buttons.
    return (
      <input
        type={type}
        className={cn(INPUT_BASE_CLASS, className)}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
