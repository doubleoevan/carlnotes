// the source of AcmeKettle.dll, which the tests of the NuGet table script read. `dotnet build` writes it for net10.0,
// with nullable types, unsafe blocks and <DebugType>none</DebugType>. the classes Steam and Whistle come from a second
// project, AcmeKettleParts, whose library no test needs

using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq.Expressions;
using System.Runtime.CompilerServices;
using System.Threading.Tasks;

[assembly: TypeForwardedTo(typeof(Acme.Kettle.Whistle))]

public class NoNamespace
{
	public Acme.Kettle.Cup? Cup;
}

namespace Acme.Kettle
{
	public delegate void PourStep<TDrink>(Cup cup, TDrink drink);

	public enum Heat
	{
		Low,
		High,
	}

	public interface IBoiler
	{
		Steam Boil(Heat heat);
	}

	public interface IKettle : IBoiler, IDisposable
	{
		event Action<Cup>? Filled;

		IReadOnlyList<Cup> Cups { get; }
	}

	public abstract class Boiler : IBoiler
	{
		protected Lid? Lid;

		public Lid.Hinge? Hinge { get; protected set; }

		protected internal Cup? Drain() => null;

		private protected Cup? Leak() => null;

		internal Cup? Peek() => null;

		protected virtual void OnBoiled(Steam steam) { }

		public abstract Steam Boil(Heat heat);
	}

	public class Kettle : Boiler, IKettle, IEnumerable<Cup>
	{
		public const int LargestVolume = 2;

		public Kettle(Action<Settings> configure) { }

		public event Action<Cup>? Filled;

		public Func<Cup, Steam, bool>? Filter { get; set; }

		public IReadOnlyList<Cup> Cups => [];

		public Cup? this[int place] => null;

		public Settings? Current { private get; set; }

		public override Steam Boil(Heat heat) => new();

		public Task<Cup> BoilAsync() => Task.FromResult(new Cup());

		public ValueTask<Cup[]> BoilAllAsync() => default;

		public Task WaitAsync() => Task.CompletedTask;

		public string Describe() => $"{Filled} {Current}";

		public Shelf<Cup> OpenShelf() => new();

		public void Pour(PourStep<Lid> step) { }

		public void Pour(string name, PourStep<Steam> step) { }

		public unsafe void Copy(byte* target, ref Cup cup) { }

		public IEnumerator<Cup> GetEnumerator() => ((IEnumerable<Cup>)Cups).GetEnumerator();

		IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();

		void IDisposable.Dispose() { }

		public static Kettle operator +(Kettle first, Kettle second) => first;

		public class Settings
		{
			public Heat Heat { get; set; }

			public Settings UseLid(Lid lid) => this;

			private class Secret { }
		}

		protected class Gauge { }
	}

	public struct Level
	{
		public Level? Next() => null;
	}

	public record Cup
	{
		public Level? Level { get; init; }
	}

	public class Lid
	{
		public class Hinge { }
	}

	public class Shelf<TItem>
	{
		public TItem? Take() => default;

		public Shelf<TItem> Where(Expression<Func<TItem, bool>> filter) => this;

		public Shelf<TResult> Map<TResult>(Func<TItem, int, TResult> map) => new();

		public TOther? Cast<TIgnored, TOther>() => default;

		public Dictionary<string, TItem> ToDictionary() => [];
	}

	public static class KettleExtensions
	{
		public static Kettle AddCups(this Kettle kettle, IEnumerable<Cup> cups) => kettle;

		public static Shelf<TItem> ToShelf<TItem>(this IEnumerable<TItem> items, Action<TItem> visit) => new();

		public static TItem Rinse<TItem>(this TItem item) => item;

		public static Cup ToCup(this object value) => new();

		public static async Task<Cup> FillAsync(this Task<Cup> cup) => await cup;

		public static Kettle Create() => new(_ => { });
	}

	internal class Element { }
}
