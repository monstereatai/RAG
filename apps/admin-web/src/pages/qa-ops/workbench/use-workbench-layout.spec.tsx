import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WorkbenchLayout } from "./workbench-layout";
import {
  normalizeWorkbenchLayoutPreferences,
  useWorkbenchLayout,
  WORKBENCH_LAYOUT_STORAGE_KEY,
} from "./use-workbench-layout";

afterEach(() => {
  localStorage.clear();
});

describe("workbench layout preferences", () => {
  it("clamps saved panel sizes and falls back from invalid values", () => {
    expect(
      normalizeWorkbenchLayoutPreferences({
        navigationSize: 900,
        workspaceSize: 30,
        navigationCollapsed: "yes",
      }),
    ).toEqual({
      navigationSize: 360,
      workspaceSize: 300,
      navigationCollapsed: false,
      workspaceCollapsed: false,
    });
  });

  it("restores and persists controlled resize and collapsed preferences", () => {
    localStorage.setItem(
      WORKBENCH_LAYOUT_STORAGE_KEY,
      JSON.stringify({ navigationSize: 320, workspaceSize: 400 }),
    );
    const { result } = renderHook(() => useWorkbenchLayout());

    expect(result.current.preferences.navigationSize).toBe(320);
    expect(result.current.preferences.workspaceSize).toBe(400);

    act(() => result.current.onResize([340, 500, 430]));
    expect(result.current.preferences.navigationSize).toBe(340);
    expect(result.current.preferences.workspaceSize).toBe(430);
    act(() => result.current.onResizeEnd([390, 500, 510]));
    act(() => result.current.toggleNavigation());

    expect(result.current.preferences.navigationSize).toBe(360);
    expect(result.current.preferences.workspaceSize).toBe(460);
    expect(result.current.preferences.navigationCollapsed).toBe(true);
    expect(JSON.parse(localStorage.getItem(WORKBENCH_LAYOUT_STORAGE_KEY) ?? "{}")).toMatchObject({
      navigationSize: 360,
      workspaceSize: 460,
      navigationCollapsed: true,
    });
  });
});

describe("WorkbenchLayout", () => {
  it("renders all three panels and exposes collapsible side panels on desktop", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    render(
      <WorkbenchLayout
        chat={<div>chat slot</div>}
        header={<div>current context</div>}
        navigation={<div>navigation slot</div>}
        workspace={<div>workspace slot</div>}
      />,
    );

    expect(screen.getByText("current context")).toBeInTheDocument();
    expect(screen.getByText("navigation slot")).toBeInTheDocument();
    expect(screen.getByText("chat slot")).toBeInTheDocument();
    expect(screen.getByText("workspace slot")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "收起会话栏" }));
    expect(screen.getByRole("button", { name: "展开会话栏" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("switches to one panel at a time on narrow screens", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 600 });
    render(
      <WorkbenchLayout
        chat={<div>chat slot</div>}
        header={<div>current context</div>}
        navigation={<div>navigation slot</div>}
        workspace={<div>workspace slot</div>}
      />,
    );

    expect(screen.getByText("chat slot")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "工作区" }));
    expect(screen.getByText("workspace slot")).toBeInTheDocument();
    expect(screen.queryByText("chat slot")).not.toBeInTheDocument();
  });
});
