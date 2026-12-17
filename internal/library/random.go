package library

import (
	"context"
	"math/rand/v2"
)

// RandomOptions filters the candidate pool for the random movie picker.
type RandomOptions struct {
	Unwatched  bool
	Chinese    bool
	Collection int
	Actor      string
	MinRating  float64
	ExcludeIDs []int
}

// RandomResult contains one randomly chosen movie and the total matching pool size.
type RandomResult struct {
	Movie    *Movie `json:"movie,omitempty"`
	PoolSize int    `json:"pool_size"`
}

// RandomMovie picks one random movie from the mounted library matching options.
func (s *Service) RandomMovie(ctx context.Context, opts RandomOptions) (RandomResult, error) {
	filter := MovieFilter{
		Page:       1,
		Limit:      1,
		Chinese:    opts.Chinese,
		Collection: opts.Collection,
		Actor:      opts.Actor,
		MinRating:  opts.MinRating,
		ExcludeIDs: opts.ExcludeIDs,
	}
	if opts.Unwatched {
		filter.Watched = "no"
	}
	first, err := s.SearchMovies(ctx, filter)
	if err != nil {
		return RandomResult{}, err
	}
	if first.Total == 0 {
		return RandomResult{PoolSize: 0}, nil
	}
	offset := rand.N(first.Total)
	if offset == 0 && len(first.Movies) > 0 {
		picked := first.Movies[0]
		return RandomResult{Movie: &picked, PoolSize: first.Total}, nil
	}
	filter.Offset = offset
	chosen, err := s.SearchMovies(ctx, filter)
	if err != nil {
		return RandomResult{}, err
	}
	if len(chosen.Movies) == 0 {
		return RandomResult{PoolSize: first.Total}, nil
	}
	picked := chosen.Movies[0]
	return RandomResult{Movie: &picked, PoolSize: first.Total}, nil
}
