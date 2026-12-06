"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export type SelectOption = { value: string; label: string };

/**
 * Select compacto con lista propia: el menú queda anclado al botón y mide
 * exactamente lo mismo, así no se sale del ancho del control como el popup
 * nativo. Mantiene el foco en el botón y anuncia la opción activa con
 * `aria-activedescendant`.
 */
export function SelectControl({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
}) {
  const menuId = `${id}-menu`;
  const [open, setOpen] = useState(false);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const [activeIndex, setActiveIndex] = useState(selectedIndex);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const typeahead = useRef<{ text: string; timer: ReturnType<typeof setTimeout> | null }>({
    text: "",
    timer: null,
  });

  const selected = options[selectedIndex] ?? options[0];
  const currentIndex = Math.min(activeIndex, Math.max(0, options.length - 1));

  useEffect(() => {
    if (!open) return;
    listRef.current?.children[currentIndex]?.scrollIntoView({ block: "nearest" });
  }, [currentIndex, open]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(
    () => () => {
      if (typeahead.current.timer) clearTimeout(typeahead.current.timer);
    },
    [],
  );

  function openMenu(index = selectedIndex) {
    setActiveIndex(index);
    setOpen(true);
  }

  function choose(index: number) {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    setOpen(false);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (!open) {
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Enter" ||
        event.key === " "
      ) {
        event.preventDefault();
        openMenu(event.key === "ArrowUp" ? options.length - 1 : selectedIndex);
      }
      return;
    }

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActiveIndex(Math.min(options.length - 1, currentIndex + 1));
        break;
      case "ArrowUp":
        event.preventDefault();
        setActiveIndex(Math.max(0, currentIndex - 1));
        break;
      case "Home":
        event.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        event.preventDefault();
        setActiveIndex(options.length - 1);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        choose(currentIndex);
        break;
      case "Escape":
        event.preventDefault();
        setOpen(false);
        break;
      case "Tab":
        setOpen(false);
        break;
      default: {
        if (event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey) break;
        const text = (typeahead.current.text + event.key).toLowerCase();
        typeahead.current.text = text;
        if (typeahead.current.timer) clearTimeout(typeahead.current.timer);
        typeahead.current.timer = setTimeout(() => {
          typeahead.current.text = "";
        }, 500);
        const match = options.findIndex((option) =>
          option.label.toLowerCase().startsWith(text),
        );
        if (match >= 0) {
          event.preventDefault();
          setActiveIndex(match);
        }
      }
    }
  }

  if (options.length === 0) return null;

  return (
    <div
      ref={rootRef}
      className={`select-control${open ? " is-open" : ""}`}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget as Node)
        ) {
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        id={id}
        className="select-trigger"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-activedescendant={open ? `${menuId}-${currentIndex}` : undefined}
        title={selected?.label}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKeyDown}
      >
        <span className="select-trigger-label">{selected?.label ?? ""}</span>
        <ChevronDown size={14} className="select-chevron" aria-hidden="true" />
      </button>
      {open && (
        <ul
          ref={listRef}
          id={menuId}
          className="select-menu"
          role="listbox"
          aria-label={label}
          onMouseDown={(event) => {
            // Mantiene el foco en el botón al elegir, pero deja usar la barra
            // de desplazamiento del menú.
            if ((event.target as HTMLElement).closest('[role="option"]')) {
              event.preventDefault();
            }
          }}
        >
          {options.map((option, index) => {
            const isSelected = option.value === value;
            return (
              <li
                key={option.value}
                id={`${menuId}-${index}`}
                role="option"
                aria-selected={isSelected}
                className={`menu-option${index === currentIndex ? " is-active" : ""}${
                  isSelected ? " is-selected" : ""
                }`}
                title={option.label}
                onClick={() => choose(index)}
              >
                <span className="menu-option-label">{option.label}</span>
                {isSelected && (
                  <Check size={14} className="menu-option-check" aria-hidden="true" />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
