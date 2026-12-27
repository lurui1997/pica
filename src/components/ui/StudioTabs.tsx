import React from 'react';

export interface StudioTabItem<T extends string = string> {
  id: T;
  label: string;
  badge?: string | number;
  icon?: React.ReactNode;
}

interface StudioTabsProps<T extends string> {
  tabs: StudioTabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  rightSlot?: React.ReactNode;
}

export function StudioTabs<T extends string>({
  tabs,
  activeId,
  onChange,
  rightSlot,
}: StudioTabsProps<T>) {
  return (
    <div className="studio-tabs-bar">
      <div className="studio-tabs" role="tablist">
        {tabs.map((tab) => {
          const isActive = tab.id === activeId;
          return (
            <button
              key={tab.id}
              id={`studio-tab-${tab.id}`}
              role="tab"
              aria-selected={isActive}
              className={`studio-tab ${isActive ? 'active' : ''}`}
              onClick={() => onChange(tab.id)}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span className="studio-tab-badge tabular">{tab.badge}</span>
              )}
            </button>
          );
        })}
      </div>
      {rightSlot && <div className="studio-tabs-right">{rightSlot}</div>}
    </div>
  );
}
