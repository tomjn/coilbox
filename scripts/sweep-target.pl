#!/usr/bin/env perl
# Delete cargo build folders that no current build uses, so target/ stops growing
# until the disk fills.
#
# Cargo 1.100 keeps each build of a crate in its own folder,
# target/<profile>/build/<crate>/<hash>/, and never removes old ones. A new hash
# appears whenever a crate's features, flags or dependency versions change, so a
# day of dependency bumps, or of switching between clippy, tests and tauri dev,
# leaves dozens of copies of every crate. cargo-sweep 0.8 reads the older layout,
# and macOS does not update file access times, so nothing on disk says which
# copies are still in use.
#
# A hash folder is kept if either:
#   - cargo reports it as part of the current build for the commands in
#     scripts/check.sh, or for the release sidecars if target/release exists
#   - anything in it changed within the last --hours
# Everything else is deleted. With --max-size, if the target folder would still
# be over that size, the oldest remaining folders no probed build uses are
# deleted too, until it fits. Deleting a folder cargo still wanted costs a
# rebuild of that crate and nothing more, because cargo rebuilds any unit whose
# folder is missing.
#
# Asking cargo runs those builds, so on a tree with stale code this compiles
# first. If any of them fails, nothing is deleted. `bun tauri dev` passes its own
# flags, so its folders are kept only by --hours.
#
# This is Perl rather than shell for flock, which macOS has no command for.
#
# Usage: perl scripts/sweep-target.pl [--hours N] [--max-size SIZE] [--delete]
# Without --delete it reports what it would remove and changes nothing.
use strict;
use warnings;
use Cwd qw(abs_path);
use Fcntl qw(:flock);
use File::Basename qw(dirname);
use File::Path qw(remove_tree);
use Getopt::Long qw(GetOptions);

my $usage = "Usage: perl scripts/sweep-target.pl [--hours N] [--max-size SIZE] [--delete]\n"
  . "Give --hours, --max-size or both. N is hours above 0. SIZE is like 20GB or 500MB.\n";
my ($hours, $max_size, $delete);
GetOptions('hours=f' => \$hours, 'max-size=s' => \$max_size, 'delete' => \$delete) or die $usage;
die $usage if @ARGV || (!defined $hours && !defined $max_size);
die $usage if defined $hours && $hours <= 0;
my $max_bytes;
if (defined $max_size) {
  my ($n, $unit) = $max_size =~ /^(\d+(?:\.\d+)?)\s*(GB|MB)$/i or die $usage;
  $max_bytes = $n * (uc($unit) eq 'GB' ? 1024**3 : 1024**2);
}

chdir(dirname(abs_path($0)) . '/..') or die "Cannot enter the repo root: $!\n";
my $target = $ENV{CARGO_TARGET_DIR} // 'target';
if (!-d $target) {
  print "No target folder at $target, nothing to sweep.\n";
  exit 0;
}

# Ask cargo which hash folders the usual builds use. Fresh units are reported
# too, so on an up to date tree this takes seconds and compiles nothing.
# Folders are compared as <crate>/<hash>. The hash already differs between
# profiles, and this avoids comparing absolute paths that a symlink could change.
my %live;
sub probe {
  my @args = @_;
  print STDERR "Checking which build folders are current: cargo @args\n";
  open(my $out, '-|', 'cargo', @args, '--message-format=json') or die "Cannot run cargo: $!\n";
  while (my $line = <$out>) {
    $live{"$1/$2"} = 1 while $line =~ m{/build/([^/"]+)/([0-9a-f]{16})/}g;
  }
  if (!close($out)) {
    die "cargo @args failed, so nothing was deleted. Fix the build and run this again.\n";
  }
}
if (-d "$target/debug") {
  probe('clippy', '--all-targets');
  # check.sh runs nextest, which builds the same test binaries as this.
  probe('test', '--workspace', '--no-run');
}
if (-d "$target/release") {
  # The crates `bun run sidecar:all` builds through scripts/build-sidecars.sh.
  probe('build', '--release', '-p', 'coilbox-unitsync-worker', '-p', 'coilbox-relay-agent');
}

# Hash folders sit at <profile>/build/<crate>/<hash>, or one level deeper under
# a target triple when building with --target.
my @all = sort grep { -d && m{/build/[^/]+/[0-9a-f]{16}$} }
  (glob("$target/*/build/*/*"), glob("$target/*/*/build/*/*"));

# Newest change time of anything under $path.
sub newest_mtime {
  my ($path) = @_;
  my @st = lstat($path) or return 0;
  my $newest = $st[9];
  return $newest unless -d _;
  opendir(my $dh, $path) or return $newest;
  for my $entry (readdir($dh)) {
    next if $entry eq '.' || $entry eq '..';
    my $t = newest_mtime("$path/$entry");
    $newest = $t if $t > $newest;
  }
  return $newest;
}

# Disk use the way du counts it, with each hard linked file counted once per
# %$seen. Uplifted binaries in target/<profile>/ are hard links into the hash
# folders, so their bytes stay on disk and the real saving can be a little lower.
sub disk_size {
  my ($path, $seen) = @_;
  my @st = lstat($path) or return 0;
  my $bytes = $seen->{"$st[0]:$st[1]"}++ ? 0 : $st[12] * 512;
  return $bytes unless -d _;
  opendir(my $dh, $path) or return $bytes;
  for my $entry (readdir($dh)) {
    $bytes += disk_size("$path/$entry", $seen) unless $entry eq '.' || $entry eq '..';
  }
  return $bytes;
}

sub human {
  my ($bytes) = @_;
  return $bytes >= 1024**3 ? sprintf('%.1f GB', $bytes / 1024**3) : sprintf('%.0f MB', $bytes / 1024**2);
}

# Folders no probed build uses are stale once older than --hours. Without
# --hours they are only candidates for the --max-size step.
my $cutoff = defined $hours ? time - $hours * 3600 : undef;
my (@stale, @candidates);
for my $dir (@all) {
  my ($crate, $hash) = $dir =~ m{/build/([^/]+)/([0-9a-f]{16})$};
  next if $live{"$crate/$hash"};
  my $newest = newest_mtime($dir);
  if (defined $cutoff && $newest <= $cutoff) {
    push @stale, $dir;
  } else {
    push @candidates, [$dir, $newest];
  }
}

my %seen;
my %size = map { ($_ => disk_size($_, \%seen)) } (@stale, map { $_->[0] } @candidates);
my $bytes = 0;
$bytes += $size{$_} for @stale;

# Over the cap, also take the oldest remaining unused folders until the target
# folder fits. Folders a probed build uses are never taken.
my $over_cap;
if (defined $max_bytes) {
  my $left = disk_size($target, {}) - $bytes;
  for my $candidate (sort { $a->[1] <=> $b->[1] } @candidates) {
    last if $left <= $max_bytes;
    push @stale, $candidate->[0];
    $bytes += $size{ $candidate->[0] };
    $left -= $size{ $candidate->[0] };
  }
  printf "Target folder after this sweep: %s, cap %s.\n", human($left), human($max_bytes);
  $over_cap = $left > $max_bytes;
}

if (!@stale) {
  printf "All %d build folders are in use or newer than the cutoff. Nothing to delete.\n", scalar @all;
  print "The current builds alone are over the cap. Only cargo clean frees more.\n" if $over_cap;
  exit 0;
}
my $size = human($bytes);

my %by_crate;
$by_crate{ ($_ =~ m{/build/([^/]+)/[0-9a-f]{16}$})[0] }++ for @stale;
print "Stale build folders by crate:\n";
for my $crate (sort { $by_crate{$b} <=> $by_crate{$a} || $a cmp $b } keys %by_crate) {
  printf "%5d %s\n", $by_crate{$crate}, $crate;
}
printf "%d of %d build folders are stale, %s.\n", scalar @stale, scalar @all, $size;

if (!$delete) {
  print "Dry run, nothing deleted. Run again with --delete to remove them.\n";
  exit 0;
}

# Hold cargo's own locks while deleting, so a build that starts now waits for
# this to finish instead of reading a folder halfway through removal. A running
# build holds both of these files.
my %roots = map { (my $root = $_) =~ s{/build/[^/]+/[0-9a-f]{16}$}{}; ($root => 1) } @stale;
my @held;
for my $root (sort keys %roots) {
  for my $lock ("$root/.cargo-lock", "$root/.cargo-build-lock") {
    open(my $fh, '>>', $lock) or die "Cannot open $lock: $!\n";
    flock($fh, LOCK_EX | LOCK_NB)
      or die "A cargo build is running ($lock is locked), so nothing was deleted. Run this again when it finishes.\n";
    push @held, $fh;
  }
}

for my $dir (@stale) {
  remove_tree($dir, { error => \my $err });
  die "Could not delete $dir\n" if @$err;
}
printf "Deleted %d build folders, %s.\n", scalar @stale, $size;
print "The current builds alone are over the cap. Only cargo clean frees more.\n" if $over_cap;
