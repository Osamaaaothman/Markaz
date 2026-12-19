import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { ShellIcon } from "./ShellIcon";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { Avatar } from "primereact/avatar";
import { OverlayPanel } from "primereact/overlaypanel";
import { Tag } from "primereact/tag";
import { useThemeStore } from "../../shared/theme/theme-store";
import { McpBell } from "../../features/ai/McpBell";
import { useAuthStore } from "../../shared/auth/auth-store";
import { useCurrentUser } from "../../shared/auth/use-current-user";
import { Logo } from "../../shared/ui/Logo";
import { NAV_ITEMS } from "./NavConfig";
import { useLayoutStore } from "./layout-store";
import { localizedName } from "../../shared/lib/localized-name";
import { groupPermissionsByResource } from "../../features/settings/permission-labels";
import { usePwaInstallStore } from "../../shared/pwa/pwa-install-store";
import { isStandalone } from "../../shared/pwa/install-state";

function initialsOf(email: string): string {
  return email.slice(0, 2).toUpperCase();
}

// Which entry of the sidebar the current path belongs to: the longest matching prefix wins, so
// /sales/invoices/new is still "Sales invoices".
function currentNav(pathname: string): (typeof NAV_ITEMS)[number] | undefined {
  return [...NAV_ITEMS]
    .filter((item) =>
      item.to === "/"
        ? pathname === "/"
        : pathname === item.to || pathname.startsWith(`${item.to}/`),
    )
    .sort((a, b) => b.to.length - a.to.length)[0];
}

export function Topbar(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const profileRef = useRef<OverlayPanel>(null);
  const installed = usePwaInstallStore((state) => state.installed) || isStandalone();
  const mode = useThemeStore((state) => state.mode);
  const toggleTheme = useThemeStore((state) => state.toggle);
  const clearAuth = useAuthStore((state) => state.clear);
  const openMobileSidebar = useLayoutStore((state) => state.openMobileSidebar);
  const openPalette = useLayoutStore((state) => state.openPalette);
  const { data: currentUser } = useCurrentUser();

  const nav = currentNav(pathname);
  const isArabic = i18n.language === "ar";
  const goBack = (): void => {
    // React Router's index counts in-app entries, unlike history.length which can
    // include another website. Direct links return to their section, then home.
    const historyState: unknown = window.history.state;
    const historyIndex = historyState && typeof historyState === "object" && "idx" in historyState
      ? historyState.idx
      : undefined;
    if (typeof historyIndex === "number" && historyIndex > 0) {
      void navigate(-1);
    } else {
      void navigate(nav && nav.to !== pathname ? nav.to : "/", { replace: true });
    }
  };
  const switchLanguage = (): void => {
    void i18n.changeLanguage(isArabic ? "en" : "ar");
  };

  const logout = (): void => {
    clearAuth();
    void navigate("/login", { replace: true });
  };
  const email = currentUser?.email ?? "";
  const displayName = email.split("@")[0] ?? email;
  const listFormat = new Intl.ListFormat(i18n.language, { style: "narrow", type: "conjunction" });

  const query = filter.trim().toLocaleLowerCase(i18n.language);
  const permissions = permissionsOpen
    ? groupPermissionsByResource(currentUser?.permissions ?? [])
        .map(({ resource, actions }) => ({
          resource,
          label: t(`settings.usersRoles.resources.${resource}`, resource),
          actions: listFormat.format(actions.map((a) => t(`settings.usersRoles.actions.${a}`, a))),
        }))
        .filter(({ label, actions }) => [label, actions].some((v) => v.toLocaleLowerCase(i18n.language).includes(query)))
    : [];

  return (
    <header className="erp-topbar">
      <button
        type="button"
        className="erp-topbar__icon-button erp-topbar__menu-toggle"
        onClick={openMobileSidebar}
        aria-label={t("shell.openMenu")}
      >
        <ShellIcon name="menu" />
      </button>

      <Logo variant="full" size={36} name={t("app.name")} className="erp-topbar__brand" />

      {pathname !== "/" ? (
        <button
          type="button"
          className="erp-topbar__icon-button erp-topbar__back"
          onClick={goBack}
          aria-label={t("shell.back")}
          title={t("shell.back")}
        >
          <ShellIcon name="back" />
        </button>
      ) : null}

      <nav className="erp-breadcrumb" aria-label={t("shell.breadcrumb")}>
        {nav?.groupKey ? (
          <>
            <span className="erp-breadcrumb__group">{t(nav.groupKey)}</span>
            <span className="erp-breadcrumb__sep" aria-hidden="true">/</span>
          </>
        ) : null}
        <span className="erp-breadcrumb__page">{nav ? t(nav.labelKey) : t("app.name")}</span>
      </nav>

      <button
        type="button"
        className="erp-topbar__search"
        onClick={openPalette}
        aria-label={t("shell.search")}
        aria-keyshortcuts="Control+k Meta+k"
      >
        <ShellIcon name="search" />
        <span>{t("shell.searchLabel")}</span>
        <kbd dir="ltr">Ctrl K</kbd>
      </button>

      <McpBell />

      <button
        type="button"
        className="erp-topbar__icon-button erp-topbar__theme"
        onClick={toggleTheme}
        aria-label={mode === "dark" ? t("theme.switchToLight") : t("theme.switchToDark")}
        title={mode === "dark" ? t("theme.switchToLight") : t("theme.switchToDark")}
      >
        <ShellIcon name={mode === "dark" ? "sun" : "moon"} />
      </button>

      <button
        type="button"
        className="erp-topbar__lang"
        onClick={switchLanguage}
        aria-label={t("language.switch")}
        title={t("language.switch")}
      >
        {isArabic ? "EN" : "عربي"}
      </button>

      <button
        type="button"
        className="erp-topbar__avatar-button"
        onClick={(e) => profileRef.current?.toggle(e)}
        aria-label={t("shell.profile")}
      >
        <Avatar
          label={currentUser ? initialsOf(email) : "…"}
          shape="circle"
          className="erp-topbar__avatar"
        />
      </button>
      <OverlayPanel ref={profileRef} className="erp-profile">
        <div className="erp-profile__head">
          <Avatar
            label={initialsOf(email)}
            shape="circle"
            size="large"
            className="erp-topbar__avatar"
          />
          <div className="erp-profile__id">
            <strong>{displayName}</strong>
            <span dir="ltr">{email}</span>
            <small>
              {currentUser
                ? localizedName(
                    { name: currentUser.companyName, nameAr: currentUser.companyNameAr },
                    i18n.language,
                  )
                : null}
              {currentUser ? ` · ${currentUser.ref}` : null}
            </small>
          </div>
        </div>

        <h3 className="erp-profile__title">{t("shell.profileRole")}</h3>
        <div className="erp-profile__tags">
          {currentUser && currentUser.roles.length > 0 ? (
            currentUser.roles.map((role) => <Tag key={role.id} value={role.name} />)
          ) : (
            <small>{t("settings.usersRoles.noRoles")}</small>
          )}
        </div>

        <div className="erp-profile__actions">
          <button
            type="button"
            className="erp-profile__action"
            aria-haspopup="dialog"
            onClick={() => {
              profileRef.current?.hide();
              setFilter("");
              setPermissionsOpen(true);
            }}
          >
            <ShellIcon name="shield" />
            {t("shell.profileCanDo")}
          </button>
          <button
            type="button"
            className="erp-profile__action"
            disabled={installed}
            onClick={() => {
              profileRef.current?.hide();
              usePwaInstallStore.getState().openInstall();
            }}
          >
            <ShellIcon name={installed ? "check" : "download"} />
            {t(installed ? "pwa.install.installed" : "pwa.install.action")}
          </button>
          <button
            type="button"
            className="erp-profile__action"
            onClick={() => { profileRef.current?.hide(); void navigate("/settings/interface"); }}
          >
            <ShellIcon name="sliders" />
            {t("nav.interface")}
          </button>
          <button
            type="button"
            className="erp-profile__action erp-profile__action--danger"
            onClick={logout}
          >
            <ShellIcon name="logout" />
            {t("actions.logout")}
          </button>
        </div>
      </OverlayPanel>
      <Dialog
        visible={permissionsOpen}
        header={t("shell.profileCanDo")}
        className="erp-profile-permissions"
        onHide={() => setPermissionsOpen(false)}
        modal
        dismissableMask
        draggable={false}
        resizable={false}
      >
        <InputText
          autoFocus
          type="search"
          placeholder={t("shell.searchPermissions")}
          aria-label={t("shell.searchPermissions")}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
        {permissions.length === 0 ? <p role="status">{t("shell.noResults")}</p> : null}
        <ul className="erp-profile__perms">
          {permissions.map(({ resource, label, actions }) => (
            <li key={resource}>
              <span>{label}</span>
              <small>{actions}</small>
            </li>
          ))}
        </ul>
      </Dialog>
    </header>
  );
}
