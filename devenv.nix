{ pkgs, ... }:

{
  languages.javascript = {
    enable = true;
    package = pkgs.nodejs_26;
    pnpm.enable = true;
  };

  packages = with pkgs; [
    actionlint
    gitleaks
    go-task
    lefthook
    zizmor
  ];

  enterShell = ''
    pnpm install
    lefthook install
  '';

  enterTest = ''
    task ci
  '';
}
